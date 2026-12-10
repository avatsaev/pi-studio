import { constants } from "node:fs";
import { access, mkdir, readdir, readlink, rename, rm, symlink, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";

import type { Logger } from "../logging/logger.js";
import { redactSource } from "../resources/spawn-runner.js";
import { ChecksumMismatchError } from "../update/binary-install.js";
import { extractTarGz } from "../update/tar-extract.js";
import {
  hostBusy,
  mayAttempt,
  readLock,
  readState,
  removeLock,
  withAttemptStart,
  withResult,
  writeLock,
  writeState,
  type AttemptFailureReason,
  type AttemptResult,
  type HostFigures,
  type InstallState,
  type PassReason,
} from "./install-state.js";
import {
  lockPath,
  MIN_GLIBC,
  pinnedPythonSet,
  targetFor,
  type PythonSet,
  type PythonTarget,
  type UvArchive,
} from "./python-set.js";

/**
 * The managed Python (swe/features/managed-python.md): `ensure(reason)` leaves the host's Python alone when it has
 * numpy, pandas and Matplotlib, and otherwise builds an environment of its own under `$PI_STUDIO_HOME/python` with
 * the pinned uv, hash-locked wheels only. Every path is bounded so that it cannot load a shared host (D9):
 *
 * - **One at a time** (L1): a single flight inside the daemon (concurrent callers get the running pass's answer)
 *   and `install.lock` across daemon restarts (a live install is `installing`, never joined by a second).
 * - **No attempt without the retry table** (§ Retries, `install-state.ts`): the attempt is recorded in
 *   `state.json` *before* the first download, so a crash counts; a refused pass starts no process.
 * - **The uv spawn** (L3 to L10): every variable of the spec, its own process group, niceness 19, output kept to its
 *   last 64 KiB and redacted, 10 minutes per step and 20 in all, then SIGTERM to the group and SIGKILL 5 s later. A
 *   process that outlives its SIGKILL is abandoned: the lock stays, so no second uv starts beside it.
 * - **Failures are cleaned once**: the partial environment and `tmp/` are removed one time (a removal that fails is
 *   logged, not repeated), the result is recorded, the lock released; an older `current` stays.
 *
 * Every process, download, clock and host figure is injected ({@link PythonSeams}; `managed-python-system.ts` has
 * the real ones), so the unit tests run no uv. `remove()` keeps the attempt record in memory: `python/` (with its
 * `state.json`) is deleted, but a client that toggles the pack in a loop still meets the 10-minute floor and the
 * retry counts.
 */

/** The three packages the Science pack's plots need. */
const PACKAGES = ["numpy", "pandas", "matplotlib"] as const;

/** The probe's answer line; anything else the interpreter prints is ignored. */
const PROBE_TAG = "PI_STUDIO_PROBE";
const PROBE_SCRIPT = [
  "import importlib.util as u",
  `print("${PROBE_TAG}", *(int(u.find_spec(n) is not None) for n in ${JSON.stringify(PACKAGES)}))`,
].join("\n");
const PROBE_ANSWER = new RegExp(`^${PROBE_TAG} ([01]) ([01]) ([01])\\s*$`, "m");

/** The import check of an environment: the three packages import. */
const CHECK_SCRIPT = `import ${PACKAGES.join(", ")}`;

/** P3: the probe's limit. */
export const PROBE_TIMEOUT_MS = 10_000;
/** The import check's limit. */
export const CHECK_TIMEOUT_MS = 60_000;
/** L7: one step's limit. */
export const STEP_LIMIT_MS = 10 * 60_000;
/** L7: all steps together. */
export const TOTAL_LIMIT_MS = 20 * 60_000;
/** L7: SIGKILL follows SIGTERM after this long. */
export const KILL_GRACE_MS = 5_000;
/** A process that is still there this long after its SIGKILL is given up on. */
export const ABANDON_WAIT_MS = 5_000;
/** L5: uv's niceness. */
export const NICENESS = 19;

/** numpy's BLAS starts one thread per core on import (32 on a 32-core host); the check needs one. */
const SINGLE_THREAD_ENV: Record<string, string> = {
  MKL_NUM_THREADS: "1",
  OMP_NUM_THREADS: "1",
  OPENBLAS_NUM_THREADS: "1",
};

/** P7 and § Error handling: less free space than this is `no_space`. */
export const MIN_FREE_BYTES = 1024 ** 3;
/** What a failure keeps of a process's output (the seam keeps 64 KiB; the wire need not carry all of it). */
export const MESSAGE_MAX_CHARS = 4096;

/** The three steps the row shows (§ Catalog and state). */
export type InstallStep = "tool" | "python" | "packages";

/** Why the prerequisite is `failed`: an attempt's reasons and the two that end a pass before an attempt. */
export type PythonFailureReason = AttemptFailureReason | "probe_failed" | "host_busy";

/** The prerequisite's state (§ Catalog and state). `installing` has no `step` when it comes from another daemon's lock. */
export type PythonStatus =
  | { state: "off" }
  | { state: "host"; path: string }
  | { state: "installing"; step?: InstallStep }
  | { state: "ready"; path: string; pythonVersion: string; setId: string }
  | {
      state: "failed";
      reason: PythonFailureReason;
      message: string;
      /** What to run by hand (absent when nothing helps, `host_busy`). */
      command?: string;
      /** ISO time of the next automatic try, when one is pending. */
      retryAt?: string;
    };

/** What the daemon asks of a process: run `command` in its own process group at `niceness`. */
export interface SpawnSpec {
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  cwd: string;
  niceness: number;
}

/** How a process ended. */
export interface ExitStatus {
  code: number | null;
  signal: NodeJS.Signals | null;
}

/** A running process that is the leader of its own group. */
export interface SpawnedProcess {
  readonly pid: number | undefined;
  /** Settles when the process and its output are done; rejects when it could not start. */
  readonly exited: Promise<ExitStatus>;
  /** The last 64 KiB of stdout and stderr so far, raw (not redacted). */
  output(): string;
  /** Signals the whole group; a group that is gone is not an error. */
  signalGroup(signal: NodeJS.Signals): void;
}

export type SpawnGroup = (spec: SpawnSpec) => SpawnedProcess;

/** Downloads uv's archive to `file` over HTTPS and refuses it unless its SHA-256 is the pinned one. */
export type UvDownload = (archive: UvArchive, file: string, signal: AbortSignal) => Promise<void>;

export interface Clock {
  now(): number;
  /** Runs `fn` once after `ms`; the returned function cancels it. */
  after(ms: number, fn: () => void): () => void;
}

export interface PythonHost {
  platform: NodeJS.Platform;
  arch: string;
  /** The glibc version ("2.35") of a glibc Linux host; `null` on any other host. */
  glibc(): Promise<string | null>;
  /** Load average, CPU count and available memory now (L11). */
  figures(): HostFigures;
  /** Bytes free for this user on the filesystem holding `path`. */
  freeBytes(path: string): Promise<number>;
  /** The absolute path of the executable `name` on the daemon's PATH, `null` when there is none. */
  which(name: string): Promise<string | null>;
}

/** Everything outside the daemon's own logic. */
export interface PythonSeams {
  download: UvDownload;
  spawn: SpawnGroup;
  clock: Clock;
  host: PythonHost;
  /** Whether a process lives; the daemon's own pid is never counted (a container's pid 1). */
  isAlive: (pid: number) => boolean;
}

export interface ManagedPythonOptions extends PythonSeams {
  /** `$PI_STUDIO_HOME`. */
  home: string;
  logger: Logger;
  /** P9: `daemon.python.managed`. */
  managed: boolean;
  /** The pinned set; default: the one the lock file defines. */
  set?: PythonSet;
  /** The shipped lock file, named in the command a failure shows; default: {@link lockPath}. */
  lockFile?: string;
  /** This daemon's pid, first in `install.lock`; default: `process.pid`. */
  pid?: number;
  /** The environment uv and the interpreters inherit; default: `process.env`. */
  env?: NodeJS.ProcessEnv;
}

/** The uv variables of L3 to L9 that do not name a path. */
const UV_SETTINGS: Readonly<Record<string, string>> = {
  UV_NO_BUILD: "1",
  UV_CONCURRENT_DOWNLOADS: "2",
  UV_CONCURRENT_INSTALLS: "1",
  UV_CONCURRENT_BUILDS: "1",
  UV_HTTP_TIMEOUT: "30",
  UV_HTTP_RETRIES: "2",
  UV_NO_CONFIG: "1",
  UV_MANAGED_PYTHON: "1",
  UV_REQUIRE_HASHES: "1",
  UV_NO_PROGRESS: "1",
  UV_COMPILE_BYTECODE: "0",
};

/** Interpreter variables that would make an environment's Python see another one's packages. */
const INTERPRETER_VARIABLES: Readonly<Record<string, true>> = {
  PYTHONHOME: true,
  PYTHONPATH: true,
  PYTHONSTARTUP: true,
  PYTHONUSERBASE: true,
  VIRTUAL_ENV: true,
};

/** A disk that is full or a quota that is reached, in uv's words and the OS's. */
const DISK_FULL_OUTPUT =
  /No space left on device|Disk quota exceeded|os error (?:28|122)\b|\bE(?:NOSPC|DQUOT)\b/i;
/** A download that could not start or finish, in uv's words. */
const NETWORK_OUTPUT =
  /error sending request|dns error|client error \(Connect\)|failed to lookup address|Request failed after \d+ retries|connection (?:refused|reset|closed)|timed out|network is unreachable|tcp connect error|Temporary failure in name resolution|Could not resolve host/i;

/** The command that gives the host's own Python the packages: the way out where the managed one cannot run. */
const PIP_COMMAND = `python3 -m pip install ${PACKAGES.join(" ")}`;
/** The probe by hand: it prints nothing when the three packages import. */
const PROBE_COMMAND = `python3 -c "import ${PACKAGES.join(", ")}"`;

/** Key prefix of an install record that a deliberate removal made void (see {@link forgetSucceeded}). */
const REMOVED_PREFIX = "removed:";

/** An attempt failed; `reason` and `message` are what is recorded and shown. */
class InstallFailure extends Error {
  constructor(
    readonly reason: AttemptFailureReason,
    message: string,
  ) {
    super(message);
    this.name = "InstallFailure";
  }
}

/** The pass was stopped from outside (the daemon is stopping, or the pack was deselected). */
class Aborted extends Error {
  constructor() {
    super("the managed Python pass was stopped");
    this.name = "Aborted";
  }
}

/** How a spawned process ended, as the flight sees it. */
type ProcessResult =
  | {
      kind: "exit";
      code: number | null;
      signal: NodeJS.Signals | null;
      output: string;
      timedOut: boolean;
    }
  | { kind: "error"; error: Error }
  | { kind: "abandoned"; output: string };

/** What the probe found. */
type ProbeResult =
  | { kind: "found"; path: string }
  | { kind: "missing" }
  | { kind: "unknown"; message: string };

/** The folders and files of `$PI_STUDIO_HOME/python` (§ Data & persistence touchpoints). */
interface PythonLayout {
  current: string;
  envs: string;
  env: (setId: string) => string;
  uvRoot: string;
  interpreters: string;
  /** Downloads and uv's cache while an install runs; removed after it. */
  tmp: string;
  cache: string;
  scratch: string;
  mpl: string;
  lock: string;
}

function layout(dir: string): PythonLayout {
  return {
    current: join(dir, "current"),
    envs: join(dir, "envs"),
    env: (setId: string): string => join(dir, "envs", setId),
    uvRoot: join(dir, "uv"),
    interpreters: join(dir, "interpreters"),
    tmp: join(dir, "tmp"),
    cache: join(dir, "tmp", "cache"),
    scratch: join(dir, "tmp", "tmp"),
    mpl: join(dir, "tmp", "mpl"),
    lock: join(dir, "tmp", "requirements.lock"),
  };
}

/** The environment's interpreter. */
function pythonOf(envDir: string): string {
  return join(envDir, "bin", "python");
}

/** The error text with the OS or network code that explains it (`fetch failed` hides it). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause: unknown = error.cause;
  const code =
    typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
      ? cause.code
      : undefined;
  return code !== undefined ? `${error.message} (${code})` : error.message;
}

/** Whether `error`, or what caused it, is a disk that is full or a quota that is reached. */
function isDiskFull(error: unknown): boolean {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    const code = (current as NodeJS.ErrnoException).code;
    if (code === "ENOSPC" || code === "EDQUOT") return true;
  }
  return false;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** The last {@link MESSAGE_MAX_CHARS} of `text`, credential-redacted first, from the start of a line. */
function tailMessage(text: string): string {
  const redacted = redactSource(text).trim();
  if (redacted.length <= MESSAGE_MAX_CHARS) return redacted;
  const cut = redacted.slice(-MESSAGE_MAX_CHARS);
  const newline = cut.indexOf("\n");
  return newline < 0 ? cut : cut.slice(newline + 1);
}

/** `text`, quoted for a POSIX shell when it needs it. */
function shellQuote(text: string): string {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** The major and minor of a glibc version ("2.35"); `[0, 0]` when it does not parse. */
function parseGlibc(version: string): [number, number] {
  const match = /^(\d+)\.(\d+)/.exec(version);
  return match ? [Number(match[1]), Number(match[2])] : [0, 0];
}

/** Whether glibc `version` ("2.35") is at least `minimum`; a version that does not parse is not. */
function glibcAtLeast(version: string, minimum: string): boolean {
  const [major, minor] = parseGlibc(version);
  const [minMajor, minMinor] = parseGlibc(minimum);
  return major > minMajor || (major === minMajor && minor >= minMinor);
}

/** `uv venv`: the pinned Python into `envDir`. */
function venvArgs(set: PythonSet, envDir: string): string[] {
  return ["venv", "--no-project", "--managed-python", "--python", set.pythonVersion, envDir];
}

/** `uv pip install`: the locked requirements into `envDir`, hashes required, wheels only. */
function installArgs(envDir: string, lockFile: string): string[] {
  return [
    "pip",
    "install",
    "--python",
    pythonOf(envDir),
    "--require-hashes",
    "--no-build",
    "-r",
    lockFile,
  ];
}

/** Whether `path` exists. */
function exists(path: string, mode: number = constants.F_OK): Promise<boolean> {
  return access(path, mode).then(
    () => true,
    () => false,
  );
}

/** `promise`, rejected with the signal's reason once `signal` aborts (an injected download may ignore it). */
function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  const { promise: result, resolve: settle, reject } = Promise.withResolvers<T>();
  const onAbort = (): void => reject(signal.reason);
  if (signal.aborted) onAbort();
  else signal.addEventListener("abort", onAbort, { once: true });
  promise.then(settle, reject).finally(() => signal.removeEventListener("abort", onAbort));
  return result;
}

/**
 * `state` with every succeeded record moved to a key of its own: a deliberate removal makes "the environment
 * is no longer there" true by the user's choice, not a loss to retry three times over a day. The record stays,
 * so the 10-minute floor between attempts still counts from it; the set itself starts without a count.
 */
function forgetSucceeded(state: InstallState): InstallState {
  const sets: InstallState["sets"] = {};
  for (const [id, record] of Object.entries(state.sets)) {
    sets[record.result?.ok === true ? `${REMOVED_PREFIX}${id}` : id] = record;
  }
  return { ...state, sets };
}

export class ManagedPython {
  private readonly dir: string;
  private readonly files: PythonLayout;
  private readonly pid: number;
  private readonly env: NodeJS.ProcessEnv;
  private readonly listeners = new Set<(status: PythonStatus) => void>();

  /** The state the daemon last showed; `null`: no pass has run in this process. */
  private current: PythonStatus | null;
  /** `state.json` as this process wrote it: authoritative once loaded, and kept across {@link remove}. */
  private state: InstallState | undefined;
  /** The probe's answer for the life of this process (P3). */
  private probeResult: ProbeResult | undefined;
  private flight: Promise<PythonStatus> | undefined;
  private removing: Promise<void> | undefined;
  private stopped = false;

  // What the running pass can be stopped through.
  private abort: "stop" | "remove" | undefined;
  private stopProcess: (() => void) | undefined;
  private downloadAbort: AbortController | undefined;
  private abandoned = false;
  private attemptStart = 0;

  constructor(private readonly options: ManagedPythonOptions) {
    this.dir = join(options.home, "python");
    this.files = layout(this.dir);
    this.pid = options.pid ?? process.pid;
    this.env = options.env ?? process.env;
    this.current = options.managed ? null : { state: "off" };
  }

  /** The last state, from memory only: no file is read and no process started. `null` before the first pass. */
  status(): PythonStatus | null {
    return this.current;
  }

  /** Calls `listener` whenever the state changes: at most five times per attempt. Returns the unsubscribe. */
  onChange(listener: (status: PythonStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * One pass (§ Behavior & algorithms). Concurrent callers share the running pass and its answer. Never rejects.
   */
  ensure(reason: PassReason): Promise<PythonStatus> {
    this.flight ??= this.fly(reason);
    return this.flight;
  }

  /**
   * Deselection (D7): stops a running pass and removes `python/` whole. The attempt record stays in memory, so a
   * loop of select and deselect keeps meeting the retry limits. Another daemon's uv is not touched.
   */
  remove(): Promise<void> {
    this.removing ??= this.removeNow().finally(() => {
      this.removing = undefined;
    });
    return this.removing;
  }

  /**
   * The daemon stops: a running uv group is stopped and no result is recorded, so the next start reads the
   * attempt as `interrupted`. Later passes do nothing.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    this.abortFlight("stop");
    await this.flight;
    await this.removing;
  }

  private async fly(reason: PassReason): Promise<PythonStatus> {
    try {
      return await this.run(reason);
    } finally {
      this.flight = undefined;
      this.abort = undefined;
      this.stopProcess = undefined;
      this.downloadAbort = undefined;
    }
  }

  private async run(reason: PassReason): Promise<PythonStatus> {
    try {
      await this.removing;
      if (this.stopped) return this.stoppedStatus();
      if (!this.options.managed) return this.setStatus({ state: "off" });

      const set = this.pinned();
      if (await this.isReady(set)) {
        // A manual pass repairs an environment damaged by hand (§ Behavior): it runs the import check.
        if (reason !== "manual" || (await this.importsPass(set)))
          return this.setStatus(this.ready(set));
        this.options.logger.warn(
          "the managed Python no longer imports its packages: rebuilding it",
        );
      }

      if ((await readLock(this.dir, this.alive)) !== null)
        return this.setStatus({ state: "installing" });

      const state = await this.loadState();
      const decision = mayAttempt(state, set.setId, reason, this.options.clock.now());
      if (!decision.allowed) {
        const { reason: failed, message, retryAt } = decision.failure;
        return this.setStatus(await this.failedStatus(set, failed, message, retryAt));
      }

      if (this.probeResult === undefined || reason === "manual")
        this.probeResult = await this.probe();
      if (this.probeResult.kind === "found") {
        return this.setStatus({ state: "host", path: this.probeResult.path });
      }
      if (this.probeResult.kind === "unknown") {
        return this.setStatus(
          await this.failedStatus(set, "probe_failed", this.probeResult.message),
        );
      }

      const target = targetFor(this.options.host.platform, this.options.host.arch);
      const unsupported = await this.unsupportedMessage(target);
      if (unsupported !== null || target === null) {
        return this.setStatus(
          await this.failedStatus(
            set,
            "unsupported_platform",
            unsupported ?? "This platform is not supported.",
          ),
        );
      }

      const free = await this.options.host.freeBytes(this.options.home);
      if (free < MIN_FREE_BYTES) {
        const message = `Less than 1 GiB is free under ${this.options.home} (${Math.floor(free / 1024 ** 2)} MiB).`;
        return this.setStatus(await this.failedStatus(set, "no_space", message));
      }

      if (reason === "bootstrap") {
        const figures = this.options.host.figures();
        if (hostBusy(figures)) {
          const message = `The machine is busy (load ${figures.load1.toFixed(1)} on ${figures.cpus} CPUs, ${Math.floor(figures.availableBytes / 1024 ** 2)} MiB available): the install waits.`;
          return this.setStatus(await this.failedStatus(set, "host_busy", message));
        }
      }

      return await this.attempt(set, target);
    } catch (error) {
      if (error instanceof Aborted) return this.abortedStatus();
      // Something outside an attempt failed (a file would not read or write); nothing was downloaded.
      this.options.logger.error({ err: error }, "the managed Python pass failed");
      const reasonOf: AttemptFailureReason = isDiskFull(error) ? "no_space" : "install_failed";
      return this.setStatus(
        await this.failedStatus(this.pinned(), reasonOf, tailMessage(describeError(error))),
      );
    }
  }

  // ---- the gates ----------------------------------------------------------------------------------------------

  private pinned(): PythonSet {
    return this.options.set ?? pinnedPythonSet();
  }

  /** `isAlive` for `install.lock`: never this daemon's own pid. */
  private readonly alive = (pid: number): boolean => pid !== this.pid && this.options.isAlive(pid);

  private async loadState(): Promise<InstallState> {
    this.state ??= await readState(this.dir, this.options.logger);
    return this.state;
  }

  /** § Behavior: `current` points at `envs/<setId>` and `.complete` exists; two file reads. */
  private async isReady(set: PythonSet): Promise<boolean> {
    try {
      const target = await readlink(this.files.current);
      if (resolve(this.dir, target) !== this.files.env(set.setId)) return false;
      await access(join(this.files.env(set.setId), ".complete"));
      return true;
    } catch {
      return false;
    }
  }

  private ready(set: PythonSet): PythonStatus {
    return {
      state: "ready",
      path: pythonOf(this.files.current),
      pythonVersion: set.pythonVersion,
      setId: set.setId,
    };
  }

  /** The message of the platform floor (P7) the host is under; `null` when it is over it. */
  private async unsupportedMessage(target: PythonTarget | null): Promise<string | null> {
    const { platform, arch } = this.options.host;
    if (target === null) {
      return `The managed Python is built for Linux and macOS on x64 and arm64; this machine is ${platform}/${arch}.`;
    }
    if (platform !== "linux") return null;
    const glibc = await this.options.host.glibc();
    if (glibc === null) {
      return "The managed Python needs a glibc Linux; this machine has another C library (musl).";
    }
    if (!glibcAtLeast(glibc, MIN_GLIBC)) {
      return `The managed Python needs glibc ${MIN_GLIBC} or newer; this machine has ${glibc}.`;
    }
    return null;
  }

  /** P3: one `python3` that asks `find_spec` for the three packages and imports none of them. */
  private async probe(): Promise<ProbeResult> {
    const python3 = await this.options.host.which("python3");
    if (python3 === null) return { kind: "missing" };
    const result = await this.runProcess(
      {
        command: python3,
        args: ["-c", PROBE_SCRIPT],
        env: { ...this.cleanEnv(false), PYTHONDONTWRITEBYTECODE: "1" },
        cwd: this.options.home,
        niceness: NICENESS,
      },
      PROBE_TIMEOUT_MS,
    );
    const couldNotTell = (why: string): ProbeResult => ({
      kind: "unknown",
      message: `The Python at ${python3} ${why}; nothing was installed.`,
    });
    if (result.kind === "error") {
      return couldNotTell(`could not be started (${result.error.message})`);
    }
    if (result.kind === "abandoned" || (result.kind === "exit" && result.timedOut)) {
      return couldNotTell(`did not answer in ${PROBE_TIMEOUT_MS / 1000} seconds`);
    }
    const answer = PROBE_ANSWER.exec(result.output);
    if (result.code !== 0 || answer === null) {
      return couldNotTell(
        `did not answer (${result.code === null ? `signal ${result.signal}` : `exit ${result.code}`})`,
      );
    }
    return answer.slice(1).every((found) => found === "1")
      ? { kind: "found", path: python3 }
      : { kind: "missing" };
  }

  // ---- the attempt --------------------------------------------------------------------------------------------

  private async attempt(set: PythonSet, target: PythonTarget): Promise<PythonStatus> {
    const { clock, logger } = this.options;
    this.attemptStart = clock.now();
    this.abandoned = false;
    // Before any download: a crash from here on counts as an attempt.
    const started = withAttemptStart(await this.loadState(), set.setId, this.attemptStart);
    await writeState(this.dir, started);
    this.state = started;
    logger.info({ setId: set.setId, target }, "installing the managed Python");

    try {
      await writeLock(this.dir, [this.pid]);
      this.setStatus({ state: "installing", step: "tool" });
      const uv = await this.toolStep(set, set.uvArchives[target]);
      this.setStatus({ state: "installing", step: "python" });
      await this.pythonStep(set, uv);
      this.setStatus({ state: "installing", step: "packages" });
      await this.packagesStep(set, uv);
      await this.checkStep(set);
      await this.complete(set);
      logger.info({ setId: set.setId }, "the managed Python is ready");
      return this.setStatus(this.ready(set));
    } catch (error) {
      if (error instanceof Aborted) throw error;
      return await this.failAttempt(set, error);
    } finally {
      if (!this.abandoned) await this.releaseLock();
    }
  }

  /** Step `tool`: uv's archive into `tmp/`, its SHA-256 checked, then unpacked to `uv/<version>/`. */
  private async toolStep(set: PythonSet, archive: UvArchive): Promise<string> {
    this.checkAbort();
    const { files } = this;
    const uv = join(files.uvRoot, set.uvVersion, basename(archive.entry));
    await rm(files.env(set.setId), { recursive: true, force: true });
    await rm(files.tmp, { recursive: true, force: true });
    await mkdir(files.scratch, { recursive: true });
    await mkdir(files.cache, { recursive: true });
    await writeFile(files.lock, set.lock);
    if (await exists(uv, constants.X_OK)) return uv;

    const file = join(files.tmp, "uv.tar.gz");
    await this.downloadUv(archive, file);
    const unpacked = join(files.tmp, "unpack");
    try {
      await extractTarGz(file, unpacked);
      const root = join(unpacked, dirname(archive.entry));
      if (!(await exists(join(root, basename(archive.entry)), constants.X_OK))) {
        throw new InstallFailure("install_failed", `The uv archive holds no ${archive.entry}.`);
      }
      await mkdir(files.uvRoot, { recursive: true });
      await rm(join(files.uvRoot, set.uvVersion), { recursive: true, force: true });
      await rename(root, join(files.uvRoot, set.uvVersion));
    } catch (error) {
      if (error instanceof InstallFailure) throw error;
      throw new InstallFailure(
        isDiskFull(error) ? "no_space" : "install_failed",
        `Could not unpack uv: ${tailMessage(describeError(error))}`,
      );
    }
    this.checkAbort();
    return uv;
  }

  /** The download of uv: one attempt under the step's limit; its failures are told apart (§ Retries). */
  private async downloadUv(archive: UvArchive, file: string): Promise<void> {
    const controller = new AbortController();
    this.downloadAbort = controller;
    const limit = this.stepLimit(STEP_LIMIT_MS);
    const timeout = new Error("the uv download ran over its limit");
    const cancel = this.options.clock.after(limit, () => controller.abort(timeout));
    try {
      await abortable(this.options.download(archive, file, controller.signal), controller.signal);
    } catch (error) {
      this.checkAbort();
      if (error === timeout) {
        throw new InstallFailure(
          "install_failed",
          `The download of uv ran longer than ${limit / 60_000} minutes.`,
        );
      }
      const text = tailMessage(describeError(error));
      if (error instanceof ChecksumMismatchError) {
        throw new InstallFailure(
          "checksum_mismatch",
          `The uv download is not the pinned file: ${text}`,
        );
      }
      if (isDiskFull(error))
        throw new InstallFailure("no_space", `The disk is full or the quota is reached: ${text}`);
      throw new InstallFailure("offline", `Could not download uv: ${text}`);
    } finally {
      cancel();
      this.downloadAbort = undefined;
    }
    this.checkAbort();
  }

  /** Step `python`: uv creates `envs/<setId>/` with the pinned Python (kept in `interpreters/`). */
  private async pythonStep(set: PythonSet, uv: string): Promise<void> {
    const result = await this.runProcess(
      this.uvSpec(uv, venvArgs(set, this.files.env(set.setId))),
      this.stepLimit(STEP_LIMIT_MS),
      true,
    );
    this.expectSuccess(result, "uv");
  }

  /** Step `packages`: the locked requirements, hashes required, wheels only. */
  private async packagesStep(set: PythonSet, uv: string): Promise<void> {
    const result = await this.runProcess(
      this.uvSpec(uv, installArgs(this.files.env(set.setId), this.files.lock)),
      this.stepLimit(STEP_LIMIT_MS),
      true,
    );
    this.expectSuccess(result, "uv");
  }

  /** The new interpreter imports the three packages (one process). */
  private async checkStep(set: PythonSet): Promise<void> {
    this.expectSuccess(
      await this.runCheck(this.files.env(set.setId), this.stepLimit(CHECK_TIMEOUT_MS)),
      "the import check",
    );
  }

  private runCheck(envDir: string, limitMs: number): Promise<ProcessResult> {
    return this.runProcess(
      {
        command: pythonOf(envDir),
        args: ["-c", CHECK_SCRIPT],
        env: {
          ...this.cleanEnv(false),
          ...SINGLE_THREAD_ENV,
          PYTHONDONTWRITEBYTECODE: "1",
          PYTHONNOUSERSITE: "1",
          MPLCONFIGDIR: this.files.mpl,
        },
        cwd: this.dir,
        niceness: NICENESS,
      },
      limitMs,
    );
  }

  /** A manual pass over a ready environment: does its interpreter still import the packages? */
  private async importsPass(set: PythonSet): Promise<boolean> {
    const result = await this.runCheck(this.files.env(set.setId), CHECK_TIMEOUT_MS);
    await rm(this.files.tmp, { recursive: true, force: true });
    return result.kind === "exit" && !result.timedOut && result.code === 0;
  }

  /** `.complete`, `current` switched by rename, the other environments and `tmp/` removed, the result recorded. */
  private async complete(set: PythonSet): Promise<void> {
    const envDir = this.files.env(set.setId);
    this.checkAbort();
    await writeFile(join(envDir, ".complete"), `${set.setId}\n`);
    const staging = `${this.files.current}.new`;
    await rm(staging, { recursive: true, force: true });
    await symlink(join("envs", set.setId), staging);
    await rename(staging, this.files.current);

    try {
      for (const name of await readdir(this.files.envs)) {
        if (name !== set.setId)
          await rm(join(this.files.envs, name), { recursive: true, force: true });
      }
      for (const name of await readdir(this.files.uvRoot).catch(() => [])) {
        if (name !== set.uvVersion)
          await rm(join(this.files.uvRoot, name), { recursive: true, force: true });
      }
      await rm(this.files.tmp, { recursive: true, force: true });
    } catch (error) {
      this.options.logger.warn(
        { err: error },
        "the managed Python is ready but old files could not be removed",
      );
    }
    await this.record(set, { ok: true });
  }

  /** Stops what runs, removes the partial environment and `tmp/` once, records the failure. */
  private async failAttempt(set: PythonSet, error: unknown): Promise<PythonStatus> {
    const failure =
      error instanceof InstallFailure
        ? error
        : new InstallFailure(
            isDiskFull(error) ? "no_space" : "install_failed",
            tailMessage(describeError(error)),
          );
    if (!(error instanceof InstallFailure))
      this.options.logger.error({ err: error }, "the managed Python install failed");
    else
      this.options.logger.warn(
        { reason: failure.reason },
        `the managed Python install failed: ${failure.message}`,
      );

    if (!this.abandoned) {
      // Once: a removal that fails is logged and not repeated.
      try {
        await rm(this.files.env(set.setId), { recursive: true, force: true });
        await rm(this.files.tmp, { recursive: true, force: true });
      } catch (cleanupError) {
        this.options.logger.warn(
          { err: cleanupError },
          "the partial managed Python could not be removed",
        );
      }
    }
    await this.record(set, { ok: false, reason: failure.reason, message: failure.message });

    const again = mayAttempt(
      this.state ?? { version: 1, sets: {} },
      set.setId,
      "bootstrap",
      this.options.clock.now(),
    );
    const retryAt = again.allowed ? undefined : again.failure.retryAt;
    return this.setStatus(await this.failedStatus(set, failure.reason, failure.message, retryAt));
  }

  /** Records how the attempt ended; memory first, so a file that cannot be written still bounds this process. */
  private async record(set: PythonSet, result: AttemptResult): Promise<void> {
    if (this.state === undefined) return;
    this.state = withResult(this.state, set.setId, result, this.options.clock.now());
    try {
      await writeState(this.dir, this.state);
    } catch (error) {
      this.options.logger.error(
        { err: error },
        "the managed Python's result could not be recorded",
      );
    }
  }

  private async releaseLock(): Promise<void> {
    try {
      await removeLock(this.dir);
    } catch (error) {
      this.options.logger.warn({ err: error }, "install.lock could not be removed");
    }
  }

  // ---- processes ----------------------------------------------------------------------------------------------

  /** The environment of a process: the daemon's, without uv's settings and without interpreter overrides. */
  private cleanEnv(forUv: boolean): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(this.env)) {
      if (value === undefined || Object.hasOwn(INTERPRETER_VARIABLES, key)) continue;
      if (forUv && key.startsWith("UV_")) continue;
      env[key] = value;
    }
    return env;
  }

  /** uv with every limit of § Load safety (L3 to L9); the proxy variables of the daemon's environment stay. */
  private uvSpec(uv: string, args: readonly string[]): SpawnSpec {
    return {
      command: uv,
      args,
      env: {
        ...this.cleanEnv(true),
        ...UV_SETTINGS,
        UV_CACHE_DIR: this.files.cache,
        UV_PYTHON_INSTALL_DIR: this.files.interpreters,
        TMPDIR: this.files.scratch,
      },
      cwd: this.dir,
      niceness: NICENESS,
    };
  }

  /** What is left of the attempt's 20 minutes for a step of at most `limitMs` (L7). */
  private stepLimit(limitMs: number): number {
    const remaining = TOTAL_LIMIT_MS - (this.options.clock.now() - this.attemptStart);
    if (remaining <= 0) {
      throw new InstallFailure(
        "install_failed",
        `The install did not finish in ${TOTAL_LIMIT_MS / 60_000} minutes.`,
      );
    }
    return Math.min(limitMs, remaining);
  }

  /**
   * Runs one process under `limitMs`: then SIGTERM to its group and SIGKILL after {@link KILL_GRACE_MS}; one
   * that is still there {@link ABANDON_WAIT_MS} later is given up on. With `lock`, uv's pid joins `install.lock`.
   */
  private async runProcess(spec: SpawnSpec, limitMs: number, lock = false): Promise<ProcessResult> {
    this.checkAbort();
    const { clock } = this.options;
    const proc = this.options.spawn(spec);
    const settled = Promise.withResolvers<ProcessResult>();
    const cancels: Array<() => void> = [];
    let timedOut = false;
    let stopping = false;
    const stop = (): void => {
      if (stopping) return;
      stopping = true;
      proc.signalGroup("SIGTERM");
      cancels.push(
        clock.after(KILL_GRACE_MS, () => proc.signalGroup("SIGKILL")),
        clock.after(KILL_GRACE_MS + ABANDON_WAIT_MS, () =>
          settled.resolve({ kind: "abandoned", output: proc.output() }),
        ),
      );
    };
    cancels.push(
      clock.after(limitMs, () => {
        timedOut = true;
        stop();
      }),
    );
    this.stopProcess = stop;
    proc.exited.then(
      (exit) => settled.resolve({ kind: "exit", ...exit, output: proc.output(), timedOut }),
      (error: unknown) => settled.resolve({ kind: "error", error: asError(error) }),
    );

    try {
      if (lock && proc.pid !== undefined) {
        try {
          await writeLock(this.dir, [this.pid, proc.pid]);
        } catch (error) {
          stop();
          await settled.promise;
          throw error;
        }
      }
      const result = await settled.promise;
      if (result.kind === "abandoned") this.abandoned = true;
      this.checkAbort();
      return result;
    } finally {
      for (const cancel of cancels) cancel();
      this.stopProcess = undefined;
    }
  }

  /** Throws {@link InstallFailure} unless `result` is a clean exit. */
  private expectSuccess(result: ProcessResult, what: string): void {
    if (result.kind === "error") {
      throw new InstallFailure(
        isDiskFull(result.error) ? "no_space" : "install_failed",
        `Could not start ${what}: ${tailMessage(describeError(result.error))}`,
      );
    }
    if (result.kind === "abandoned") {
      throw new InstallFailure(
        "install_failed",
        `${what} did not stop after SIGKILL and may still be running.\n${tailMessage(result.output)}`.trim(),
      );
    }
    const text = tailMessage(result.output);
    if (result.timedOut) {
      throw new InstallFailure(
        "install_failed",
        `${what} was stopped: it ran over its time limit.\n${text}`.trim(),
      );
    }
    if (result.code === 0 && result.signal === null) return;
    const exit =
      result.code === null ? `was stopped by ${result.signal}` : `exited with code ${result.code}`;
    const reason: AttemptFailureReason = DISK_FULL_OUTPUT.test(text)
      ? "no_space"
      : NETWORK_OUTPUT.test(text)
        ? "offline"
        : "install_failed";
    throw new InstallFailure(reason, text === "" ? `${what} ${exit}.` : text);
  }

  // ---- stopping, removing -------------------------------------------------------------------------------------

  private checkAbort(): void {
    if (this.abort !== undefined) throw new Aborted();
  }

  private abortFlight(why: "stop" | "remove"): void {
    if (this.flight === undefined) return;
    this.abort = why;
    this.stopProcess?.();
    this.downloadAbort?.abort(new Aborted());
  }

  private async removeNow(): Promise<void> {
    this.abortFlight("remove");
    await this.flight;
    try {
      this.state = forgetSucceeded(await this.loadState());
    } catch (error) {
      this.options.logger.warn(
        { err: error },
        "state.json could not be read before removing the managed Python",
      );
    }
    await rm(this.dir, { recursive: true, force: true });
    this.current = this.options.managed ? null : { state: "off" };
  }

  /** What a pass that was stopped from outside answers; it records nothing. */
  private abortedStatus(): PythonStatus {
    return {
      state: "failed",
      reason: "interrupted",
      message:
        this.abort === "remove"
          ? "The pack was deselected during the install."
          : "The daemon stopped during the install.",
    };
  }

  private stoppedStatus(): PythonStatus {
    return { state: "failed", reason: "interrupted", message: "The daemon is stopping." };
  }

  // ---- status -------------------------------------------------------------------------------------------------

  private setStatus(next: PythonStatus): PythonStatus {
    if (JSON.stringify(next) === JSON.stringify(this.current)) return next;
    this.current = next;
    for (const listener of this.listeners) {
      try {
        listener(next);
      } catch (error) {
        this.options.logger.error({ err: error }, "a managed Python listener failed");
      }
    }
    return next;
  }

  /** A failed state: `command` is what to run by hand, `retryAt` (epoch ms) becomes an ISO time. */
  private async failedStatus(
    set: PythonSet,
    reason: PythonFailureReason,
    message: string,
    retryAt?: number,
  ): Promise<PythonStatus> {
    const command = await this.handCommand(set, reason);
    return {
      state: "failed",
      reason,
      message,
      ...(command !== undefined && { command }),
      ...(retryAt !== undefined && { retryAt: new Date(retryAt).toISOString() }),
    };
  }

  /**
   * The command to run by hand. A failed install: its own steps, with the pinned uv once it is unpacked (the
   * plain `uv` before). Where the managed install cannot run (`unsupported_platform`) or the host's Python is
   * the thing in doubt (`probe_failed`): the host's. Nothing for `host_busy`: **Try again** is the answer.
   */
  private async handCommand(
    set: PythonSet,
    reason: PythonFailureReason,
  ): Promise<string | undefined> {
    if (reason === "host_busy") return undefined;
    if (reason === "unsupported_platform") return PIP_COMMAND;
    if (reason === "probe_failed") return PROBE_COMMAND;
    const target = targetFor(this.options.host.platform, this.options.host.arch);
    const pinnedUv =
      target === null
        ? undefined
        : join(this.files.uvRoot, set.uvVersion, basename(set.uvArchives[target].entry));
    const uv = pinnedUv !== undefined && (await exists(pinnedUv, constants.X_OK)) ? pinnedUv : "uv";
    const envDir = this.files.env(set.setId);
    const lockFile = this.options.lockFile ?? lockPath();
    const quoted = (args: readonly string[]): string => args.map(shellQuote).join(" ");
    return [
      `UV_PYTHON_INSTALL_DIR=${shellQuote(this.files.interpreters)} ${shellQuote(uv)} ${quoted(venvArgs(set, envDir))}`,
      `${shellQuote(uv)} ${quoted(installArgs(envDir, lockFile))}`,
    ].join(" && ");
  }
}
