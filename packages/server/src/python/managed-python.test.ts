import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import { buildTarGz } from "../test-support/tar-fixture.js";
import { ChecksumMismatchError } from "../update/binary-install.js";
import {
  installLockPath,
  installStatePath,
  readState,
  recordAttemptStart,
  recordResult,
  writeLock,
  type AttemptResult,
  type HostFigures,
  type InstallState,
} from "./install-state.js";
import {
  ABANDON_WAIT_MS,
  CHECK_TIMEOUT_MS,
  KILL_GRACE_MS,
  ManagedPython,
  MESSAGE_MAX_CHARS,
  NICENESS,
  PROBE_TIMEOUT_MS,
  STEP_LIMIT_MS,
  TOTAL_LIMIT_MS,
  type Clock,
  type ExitStatus,
  type PythonHost,
  type PythonStatus,
  type SpawnedProcess,
  type SpawnSpec,
} from "./managed-python.js";
import { buildPythonSet, UV_ARCHIVES, UV_VERSION, type PythonSet } from "./python-set.js";

const SEC = 1_000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const GIB = 1024 ** 3;
const T0 = Date.UTC(2026, 11, 10, 8, 0, 0);
const DAEMON_PID = 4242;

const SET_A: PythonSet = buildPythonSet("numpy==2.0.0 --hash=sha256:aa\n");
const SET_B: PythonSet = buildPythonSet("numpy==2.0.1 --hash=sha256:bb\n");
const UV_ENTRY = UV_ARCHIVES["linux-x64"].entry;

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

/** A clock that moves only when a test says so; its timers fire in time order. */
class FakeClock implements Clock {
  private time = T0;
  private timers: Array<{ at: number; fn: () => void }> = [];

  now(): number {
    return this.time;
  }

  after(ms: number, fn: () => void): () => void {
    const timer = { at: this.time + ms, fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((t) => t !== timer);
    };
  }

  /** Moves time forward by `ms`, firing every timer that comes due on the way. */
  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      const due = this.timers
        .filter((t) => t.at <= target)
        .toSorted((a, b) => a.at - b.at)
        .at(0);
      if (due === undefined) break;
      this.timers = this.timers.filter((t) => t !== due);
      this.time = Math.max(this.time, due.at);
      due.fn();
    }
    this.time = target;
  }

  get pending(): number {
    return this.timers.length;
  }
}

let nextPid = 5000;

/** A process the test controls: it exits when told to, or when a signal it does not ignore arrives. */
class FakeProcess implements SpawnedProcess {
  readonly pid: number | undefined = nextPid++;
  readonly signals: NodeJS.Signals[] = [];
  /** The signals that end the process; the default ends it on SIGTERM. */
  dieOn = new Set<NodeJS.Signals>(["SIGTERM", "SIGKILL"]);
  private text = "";
  private readonly done = Promise.withResolvers<ExitStatus>();
  readonly exited: Promise<ExitStatus> = this.done.promise;

  output(): string {
    return this.text;
  }

  signalGroup(signal: NodeJS.Signals): void {
    this.signals.push(signal);
    if (this.dieOn.has(signal)) this.done.resolve({ code: null, signal });
  }

  exit(code: number, output = ""): void {
    this.text += output;
    this.done.resolve({ code, signal: null });
  }

  fail(error: Error): void {
    this.done.reject(error);
  }
}

type Kind = "probe" | "venv" | "install" | "check";

interface Spawned {
  kind: Kind;
  spec: SpawnSpec;
  proc: FakeProcess;
}

function kindOf(spec: SpawnSpec): Kind {
  if (spec.args[0] === "venv") return "venv";
  if (spec.args[0] === "pip") return "install";
  return spec.args[1]?.includes("find_spec") ? "probe" : "check";
}

interface RigOptions {
  managed?: boolean;
  set?: PythonSet;
  home?: string;
  pid?: number;
  platform?: NodeJS.Platform;
  arch?: string;
  glibc?: string | null;
  python3?: string | null;
  figures?: { load1: number; cpus: number; availableBytes: number };
  freeBytes?: number;
  env?: NodeJS.ProcessEnv;
  clock?: FakeClock;
}

/** A `ManagedPython` over fakes: the processes, the download, the clock and the host's figures. */
class Rig {
  readonly home: string;
  readonly dir: string;
  readonly clock: FakeClock;
  readonly spawned: Spawned[] = [];
  readonly alive = new Set<number>();
  readonly logs = recordingLogger();
  readonly set: PythonSet;
  /** What each kind of process does when it starts; the default is a clean success. */
  readonly handlers: Partial<Record<Kind, (spawned: Spawned) => void>> = {};
  readonly download = vi.fn(async (_archive: unknown, file: string, _signal: AbortSignal) => {
    writeFileSync(file, buildTarGz([{ name: UV_ENTRY, content: "#!/bin/sh\n", mode: 0o755 }]));
  });
  /** What the host reports right now; a test can change it between passes. */
  figures: HostFigures = { load1: 0.2, cpus: 4, availableBytes: 8 * GIB };
  readonly mp: ManagedPython;
  readonly changes: PythonStatus[] = [];

  constructor(options: RigOptions = {}) {
    const home = options.home ?? mkdirTemp();
    this.home = home;
    this.dir = join(home, "python");
    this.clock = options.clock ?? new FakeClock();
    this.set = options.set ?? SET_A;
    if (options.figures !== undefined) this.figures = options.figures;
    const host: PythonHost = {
      platform: options.platform ?? "linux",
      arch: options.arch ?? "x64",
      glibc: () => Promise.resolve(options.glibc === undefined ? "2.35" : options.glibc),
      figures: () => this.figures,
      freeBytes: () => Promise.resolve(options.freeBytes ?? 50 * GIB),
      which: () =>
        Promise.resolve(options.python3 === undefined ? "/usr/bin/python3" : options.python3),
    };
    this.mp = new ManagedPython({
      home,
      logger: this.logs.logger,
      managed: options.managed ?? true,
      set: this.set,
      lockFile: "/opt/pi-studio/requirements.lock",
      pid: options.pid ?? DAEMON_PID,
      env: options.env ?? {
        PATH: "/usr/bin:/bin",
        HOME: "/home/u",
        HTTPS_PROXY: "http://proxy.example:3128",
        UV_INDEX_URL: "https://mirror.example/simple",
        UV_CACHE_DIR: "/home/u/.cache/uv",
        PYTHONPATH: "/somewhere",
        VIRTUAL_ENV: "/venv",
      },
      download: this.download,
      spawn: (spec) => this.spawn(spec),
      clock: this.clock,
      host,
      isAlive: (pid) => this.alive.has(pid),
    });
    this.mp.onChange((status) => this.changes.push(status));
  }

  private spawn(spec: SpawnSpec): SpawnedProcess {
    const spawned: Spawned = { kind: kindOf(spec), spec, proc: new FakeProcess() };
    this.spawned.push(spawned);
    (this.handlers[spawned.kind] ?? defaultHandlers[spawned.kind])(spawned);
    return spawned.proc;
  }

  of(kind: Kind): Spawned[] {
    return this.spawned.filter((s) => s.kind === kind);
  }

  /** Every uv process (the steps `python` and `packages`). */
  get uv(): Spawned[] {
    return this.spawned.filter((s) => s.kind === "venv" || s.kind === "install");
  }

  envDir(set: PythonSet = this.set): string {
    return join(this.dir, "envs", set.setId);
  }

  state(): Promise<InstallState> {
    return readState(this.dir, silentLogger());
  }

  /** A new daemon process over the same files. */
  restart(options: RigOptions = {}): Rig {
    return new Rig({ home: this.home, clock: this.clock, set: this.set, ...options });
  }
}

const defaultHandlers: Record<Kind, (spawned: Spawned) => void> = {
  probe: ({ proc }) => proc.exit(0, "PI_STUDIO_PROBE 0 0 0\n"),
  venv: ({ spec, proc }) => {
    mkdirSync(join(spec.args.at(-1) ?? "", "bin"), { recursive: true });
    proc.exit(0);
  },
  install: ({ proc }) => proc.exit(0),
  check: ({ proc }) => proc.exit(0),
};

function mkdirTemp(): string {
  const home = mkdtempSync(join(tmpdir(), "pi-studio-managed-python-"));
  homes.push(home);
  return home;
}

/** Waits for `condition`: the flight under test is asynchronous (file I/O between the processes). */
function until(condition: () => boolean): Promise<void> {
  return vi.waitFor(
    () => {
      if (!condition()) throw new Error("not yet");
    },
    { timeout: 5_000, interval: 2 },
  );
}

/** A ready environment of `set` on disk: its folder, `.complete` and `current`. */
function seedReady(dir: string, set: PythonSet): void {
  const env = join(dir, "envs", set.setId);
  mkdirSync(join(env, "bin"), { recursive: true });
  writeFileSync(join(env, ".complete"), "");
  symlinkSync(join("envs", set.setId), join(dir, "current"));
}

function failed(status: PythonStatus): Extract<PythonStatus, { state: "failed" }> {
  if (status.state !== "failed") throw new Error(`expected failed, got ${JSON.stringify(status)}`);
  return status;
}

function fail(reason: "offline" | "install_failed", message = "x"): AttemptResult {
  return { ok: false, reason, message };
}

describe("ensure: the branches that start nothing", () => {
  it("is off when the daemon turns the feature off: no process, no file, no download", async () => {
    const rig = new Rig({ managed: false });
    expect(rig.mp.status()).toEqual({ state: "off" });
    expect(await rig.mp.ensure("bootstrap")).toEqual({ state: "off" });
    expect(rig.spawned).toEqual([]);
    expect(rig.download).not.toHaveBeenCalled();
    expect(existsSync(rig.dir)).toBe(false);
  });

  it("has no state before a pass and reads no file for status()", () => {
    const rig = new Rig({ home: "/nonexistent/pi-studio-home" });
    expect(rig.mp.status()).toBeNull();
  });

  it("uses the host's Python when it has the three packages, and writes nothing", async () => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) => proc.exit(0, "PI_STUDIO_PROBE 1 1 1\n");

    expect(await rig.mp.ensure("bootstrap")).toEqual({ state: "host", path: "/usr/bin/python3" });

    expect(rig.download).not.toHaveBeenCalled();
    expect(existsSync(rig.dir)).toBe(false);
    const [probe] = rig.of("probe");
    expect(probe?.spec).toMatchObject({ command: "/usr/bin/python3", niceness: NICENESS });
    // The probe asks `find_spec` for each package and imports none of them.
    const script = probe?.spec.args[1] ?? "";
    expect(script).toContain("find_spec");
    expect(script).not.toMatch(/^import (numpy|pandas|matplotlib)/m);
    for (const name of ["numpy", "pandas", "matplotlib"]) expect(script).toContain(name);
  });

  it("probes once per daemon process and again on a manual pass", async () => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) => proc.exit(0, "PI_STUDIO_PROBE 1 1 1\n");
    await rig.mp.ensure("bootstrap");
    await rig.mp.ensure("selection");
    await rig.mp.ensure("bootstrap");
    expect(rig.of("probe")).toHaveLength(1);
    await rig.mp.ensure("manual");
    expect(rig.of("probe")).toHaveLength(2);
  });

  it("ignores what else the interpreter prints around the probe's answer line", async () => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) =>
      proc.exit(0, "site hook says hi\nPI_STUDIO_PROBE 1 1 1\nDeprecationWarning: x\n");
    expect(await rig.mp.ensure("bootstrap")).toMatchObject({ state: "host" });
  });

  it("is ready from the link and .complete after a restart, with no process", async () => {
    const rig = new Rig();
    seedReady(rig.dir, rig.set);
    for (const next of [rig.restart(), rig.restart()]) {
      expect(await next.mp.ensure("bootstrap")).toEqual({
        state: "ready",
        path: join(rig.dir, "current", "bin", "python"),
        pythonVersion: rig.set.pythonVersion,
        setId: rig.set.setId,
      });
      expect(next.spawned).toEqual([]);
      expect(next.download).not.toHaveBeenCalled();
    }
  });

  it("is not ready when current names another set or .complete is missing: it installs", async () => {
    const other = new Rig();
    seedReady(other.dir, SET_B);
    expect(await other.mp.ensure("bootstrap")).toMatchObject({
      state: "ready",
      setId: SET_A.setId,
    });
    expect(other.download).toHaveBeenCalledTimes(1);

    const half = new Rig();
    mkdirSync(join(half.envDir(), "bin"), { recursive: true });
    symlinkSync(join("envs", half.set.setId), join(half.dir, "current"));
    expect(await half.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
    expect(half.download).toHaveBeenCalledTimes(1);
  });

  it("reports installing from a lock that names a live process and starts nothing", async () => {
    const rig = new Rig();
    await writeLock(rig.dir, [9001, 9002]);
    rig.alive.add(9002);
    expect(await rig.mp.ensure("bootstrap")).toEqual({ state: "installing" });
    expect(rig.spawned).toEqual([]);
    expect(rig.download).not.toHaveBeenCalled();
  });

  it("ignores a lock whose processes are gone, and a lock that names only this daemon's pid", async () => {
    const dead = new Rig();
    await writeLock(dead.dir, [9001, 9002]);
    expect(await dead.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });

    // A container restarts with the same pid 1: the old daemon's pid is this daemon's own.
    const collision = new Rig({ pid: 1 });
    await writeLock(collision.dir, [1, 9003]);
    collision.alive.add(1);
    expect(await collision.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
  });

  it("answers a refused attempt with the recorded failure, retryAt as an ISO time, and starts nothing", async () => {
    const rig = new Rig();
    await recordAttemptStart(rig.dir, rig.set.setId, T0 - 10 * MIN, silentLogger());
    await recordResult(
      rig.dir,
      rig.set.setId,
      fail("offline", "no route"),
      T0 - 9 * MIN,
      silentLogger(),
    );

    const status = failed(await rig.mp.ensure("bootstrap"));
    expect(status).toMatchObject({ reason: "offline", message: "no route" });
    expect(status.retryAt).toBe(new Date(T0 - 10 * MIN + HOUR).toISOString());
    expect(status.command).toContain("pip install");
    expect(rig.spawned).toEqual([]);
    expect(rig.download).not.toHaveBeenCalled();
  });

  it("gives install_failed, no_space and checksum_mismatch no automatic retry and no retryAt", async () => {
    for (const reason of ["install_failed", "no_space", "checksum_mismatch"] as const) {
      const rig = new Rig();
      await recordAttemptStart(rig.dir, rig.set.setId, T0 - 2 * HOUR, silentLogger());
      await recordResult(
        rig.dir,
        rig.set.setId,
        { ok: false, reason, message: "m" },
        T0 - 2 * HOUR + MIN,
        silentLogger(),
      );
      const status = failed(await rig.mp.ensure("selection"));
      expect(status.reason).toBe(reason);
      expect(status.retryAt).toBeUndefined();
      expect(rig.spawned).toEqual([]);
    }
  });
});

describe("ensure: the probe", () => {
  it("installs when there is no python3 on PATH, without starting a process for the probe", async () => {
    const rig = new Rig({ python3: null });
    expect(await rig.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
    expect(rig.of("probe")).toEqual([]);
  });

  it("installs when the host's Python lacks any one of the packages", async () => {
    for (const answer of ["0 1 1", "1 0 1", "1 1 0"]) {
      const rig = new Rig();
      rig.handlers.probe = ({ proc }) => proc.exit(0, `PI_STUDIO_PROBE ${answer}\n`);
      expect(await rig.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
    }
  });

  it("gives probe_failed after 10 s for a python3 that hangs, with no download", async () => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) => proc.dieOn.delete("SIGTERM");
    const pending = rig.mp.ensure("manual");
    await until(() => rig.spawned.length === 1);
    const [probe] = rig.spawned;

    rig.clock.advance(PROBE_TIMEOUT_MS - 1);
    expect(probe?.proc.signals).toEqual([]);
    rig.clock.advance(1);
    expect(probe?.proc.signals).toEqual(["SIGTERM"]);
    rig.clock.advance(KILL_GRACE_MS);
    expect(probe?.proc.signals).toEqual(["SIGTERM", "SIGKILL"]);

    const status = failed(await pending);
    expect(status.reason).toBe("probe_failed");
    expect(status.message).toContain("10 seconds");
    expect(rig.download).not.toHaveBeenCalled();
    expect(rig.uv).toEqual([]);
    expect(existsSync(rig.dir)).toBe(false);
    expect(rig.clock.pending).toBe(0);
  });

  it("keeps probe_failed for the life of the process, and asks again on a manual pass", async () => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) => proc.exit(1, "Segmentation fault");
    expect(failed(await rig.mp.ensure("bootstrap")).reason).toBe("probe_failed");
    expect(failed(await rig.mp.ensure("selection")).reason).toBe("probe_failed");
    expect(rig.of("probe")).toHaveLength(1);

    rig.handlers.probe = ({ proc }) => proc.exit(0, "PI_STUDIO_PROBE 1 1 1\n");
    expect(await rig.mp.ensure("manual")).toMatchObject({ state: "host" });
    expect(rig.of("probe")).toHaveLength(2);
  });

  it.each([
    ["an answer without the tag", (p: FakeProcess) => p.exit(0, "1 1 1\n")],
    ["a malformed answer", (p: FakeProcess) => p.exit(0, "PI_STUDIO_PROBE 1 1\n")],
    ["a crash after the answer", (p: FakeProcess) => p.exit(139, "PI_STUDIO_PROBE 1 1 1\n")],
    ["a process that cannot start", (p: FakeProcess) => p.fail(new Error("spawn EACCES"))],
  ])("treats %s as could not tell", async (_name, act) => {
    const rig = new Rig();
    rig.handlers.probe = ({ proc }) => act(proc);
    const status = failed(await rig.mp.ensure("bootstrap"));
    expect(status.reason).toBe("probe_failed");
    expect(status.command).toContain("python3");
    expect(rig.download).not.toHaveBeenCalled();
  });
});

describe("ensure: the floors", () => {
  it.each<[string, RigOptions]>([
    ["glibc 2.17", { glibc: "2.17" }],
    ["glibc 2.9 (numerically below 2.28)", { glibc: "2.9" }],
    ["musl", { glibc: null }],
    ["Windows", { platform: "win32" }],
    ["a 32-bit CPU", { arch: "ia32" }],
  ])("is unsupported_platform on %s: no download, nothing recorded", async (_name, options) => {
    const rig = new Rig(options);
    const status = failed(await rig.mp.ensure("selection"));
    expect(status.reason).toBe("unsupported_platform");
    expect(status.command).toContain("pip install");
    expect(rig.download).not.toHaveBeenCalled();
    expect(rig.uv).toEqual([]);
    expect(existsSync(installStatePath(rig.dir))).toBe(false);
  });

  it.each([
    ["glibc 2.28", "2.28"],
    ["glibc 2.28.1-ish", "2.28.5"],
    ["glibc 2.35", "2.35"],
    ["glibc 3.0", "3.0"],
  ])("installs on %s", async (_name, glibc) => {
    const rig = new Rig({ glibc });
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
  });

  it("does not look at glibc on macOS", async () => {
    const rig = new Rig({ platform: "darwin", arch: "arm64", glibc: null });
    rig.download.mockImplementation(async (_archive, file) => {
      writeFileSync(
        file,
        buildTarGz([
          { name: UV_ARCHIVES["darwin-arm64"].entry, content: "#!/bin/sh\n", mode: 0o755 },
        ]),
      );
    });
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
  });

  it("is no_space under 1 GiB free: no download, nothing recorded", async () => {
    const rig = new Rig({ freeBytes: GIB - 1 });
    const status = failed(await rig.mp.ensure("manual"));
    expect(status.reason).toBe("no_space");
    expect(rig.download).not.toHaveBeenCalled();
    expect(existsSync(installStatePath(rig.dir))).toBe(false);
    // Exactly 1 GiB is enough.
    expect(await new Rig({ freeBytes: GIB }).mp.ensure("manual")).toMatchObject({ state: "ready" });
  });

  it.each<[string, { load1: number; cpus: number; availableBytes: number }]>([
    ["a load above the CPU count", { load1: 4.5, cpus: 4, availableBytes: 8 * GIB }],
    ["under 1 GiB available", { load1: 0.1, cpus: 4, availableBytes: GIB - 1 }],
  ])("is host_busy at a daemon start with %s, and only then", async (_name, figures) => {
    const rig = new Rig({ figures });
    const status = failed(await rig.mp.ensure("bootstrap"));
    expect(status.reason).toBe("host_busy");
    expect(status.command).toBeUndefined();
    expect(rig.download).not.toHaveBeenCalled();
    expect(existsSync(installStatePath(rig.dir))).toBe(false);

    // Not an attempt: the user's own requests do not wait for a quiet host.
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
    expect((await rig.state()).sets[rig.set.setId]?.attempts).toBe(1);
  });

  it("asks a later bootstrap pass again once the host is quiet", async () => {
    const rig = new Rig({ figures: { load1: 9, cpus: 4, availableBytes: 8 * GIB } });
    expect(failed(await rig.mp.ensure("bootstrap")).reason).toBe("host_busy");
    rig.figures = { load1: 0.5, cpus: 4, availableBytes: 8 * GIB };
    expect(await rig.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
  });
});

describe("ensure: a successful install", () => {
  it("runs the steps in order and leaves a ready environment", async () => {
    const rig = new Rig();
    rig.download.mockImplementation(async (_archive, file) => {
      // The attempt is recorded and the lock taken before the download starts.
      const record = (await rig.state()).sets[rig.set.setId];
      expect(record).toMatchObject({ attempts: 1, startedAt: T0 });
      expect(record?.result).toBeUndefined();
      expect(JSON.parse(readFileSync(installLockPath(rig.dir), "utf8"))).toEqual({
        pids: [DAEMON_PID],
      });
      writeFileSync(file, buildTarGz([{ name: UV_ENTRY, content: "#!/bin/sh\n", mode: 0o755 }]));
    });
    rig.handlers.install = (spawned) => {
      expect(existsSync(join(rig.envDir(), ".complete"))).toBe(false);
      spawned.proc.exit(0);
    };
    rig.handlers.check = (spawned) => {
      // Neither `.complete` nor `current` exist before the import check passes.
      expect(existsSync(join(rig.envDir(), ".complete"))).toBe(false);
      expect(existsSync(join(rig.dir, "current"))).toBe(false);
      spawned.proc.exit(0);
    };

    const status = await rig.mp.ensure("selection");

    expect(rig.spawned.map((s) => s.kind)).toEqual(["probe", "venv", "install", "check"]);
    expect(status).toEqual({
      state: "ready",
      path: join(rig.dir, "current", "bin", "python"),
      pythonVersion: rig.set.pythonVersion,
      setId: rig.set.setId,
    });
    expect(
      rig.changes.map((s) => (s.state === "installing" ? `installing:${s.step}` : s.state)),
    ).toEqual(["installing:tool", "installing:python", "installing:packages", "ready"]);
    expect(readlinkSync(join(rig.dir, "current"))).toBe(join("envs", rig.set.setId));
    expect(existsSync(join(rig.envDir(), ".complete"))).toBe(true);
    // uv is unpacked to uv/<version>/uv and executable; tmp and the lock are gone.
    expect(statSync(join(rig.dir, "uv", UV_VERSION, "uv")).mode & 0o111).not.toBe(0);
    expect(existsSync(join(rig.dir, "tmp"))).toBe(false);
    expect(existsSync(installLockPath(rig.dir))).toBe(false);
    expect((await rig.state()).sets[rig.set.setId]).toMatchObject({
      attempts: 1,
      result: { ok: true },
    });
  });

  it("puts uv's pid into install.lock beside the daemon's while uv runs", async () => {
    const rig = new Rig();
    rig.handlers.venv = () => undefined;
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("venv").length === 1);
    const [venv] = rig.of("venv");
    await until(() => {
      try {
        const { pids } = JSON.parse(readFileSync(installLockPath(rig.dir), "utf8")) as {
          pids: number[];
        };
        return pids.length === 2;
      } catch {
        return false;
      }
    });
    expect(JSON.parse(readFileSync(installLockPath(rig.dir), "utf8"))).toEqual({
      pids: [DAEMON_PID, venv?.proc.pid],
    });
    defaultHandlers.venv(venv as Spawned);
    await pending;
  });

  it("starts uv with every limit of the spec, in its own group at niceness 19", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    const uv = join(rig.dir, "uv", UV_VERSION, "uv");

    for (const spawned of rig.uv) {
      expect(spawned.spec.command).toBe(uv);
      expect(spawned.spec.niceness).toBe(19);
      expect(spawned.spec.cwd).toBe(rig.dir);
      expect(spawned.spec.env).toMatchObject({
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
        // Files stay in python/: not /tmp, not ~/.cache.
        UV_CACHE_DIR: join(rig.dir, "tmp", "cache"),
        UV_PYTHON_INSTALL_DIR: join(rig.dir, "interpreters"),
        TMPDIR: join(rig.dir, "tmp", "tmp"),
        // The daemon's proxy settings and PATH apply.
        HTTPS_PROXY: "http://proxy.example:3128",
        PATH: "/usr/bin:/bin",
      });
      // The user's own uv settings and interpreter overrides do not.
      expect(spawned.spec.env).not.toHaveProperty("PYTHONPATH");
      expect(spawned.spec.env).not.toHaveProperty("VIRTUAL_ENV");
      expect(spawned.spec.env.UV_INDEX_URL).toBeUndefined();
      expect(spawned.spec.env.UV_CACHE_DIR).not.toBe("/home/u/.cache/uv");
    }

    const [venv, install] = rig.uv;
    expect(venv?.spec.args).toEqual([
      "venv",
      "--no-project",
      "--managed-python",
      "--python",
      rig.set.pythonVersion,
      rig.envDir(),
    ]);
    expect(install?.spec.args).toEqual([
      "pip",
      "install",
      "--python",
      join(rig.envDir(), "bin", "python"),
      "--require-hashes",
      "--no-build",
      "-r",
      join(rig.dir, "tmp", "requirements.lock"),
    ]);
  });

  it("installs the locked requirements: the lock file uv reads is the pinned set's text", async () => {
    const rig = new Rig();
    let lock = "";
    rig.handlers.install = ({ spec, proc }) => {
      lock = readFileSync(spec.args.at(-1) ?? "", "utf8");
      proc.exit(0);
    };
    await rig.mp.ensure("selection");
    expect(lock).toBe(rig.set.lock);
  });

  it("runs the import check with the new interpreter, outside the user's Python settings", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    const [check] = rig.of("check");
    expect(check?.spec.command).toBe(join(rig.envDir(), "bin", "python"));
    expect(check?.spec.args).toEqual(["-c", "import numpy, pandas, matplotlib"]);
    expect(check?.spec.niceness).toBe(19);
    expect(check?.spec.env).not.toHaveProperty("PYTHONPATH");
    expect(check?.spec.env).toMatchObject({
      PYTHONNOUSERSITE: "1",
      PYTHONDONTWRITEBYTECODE: "1",
      MPLCONFIGDIR: join(rig.dir, "tmp", "mpl"),
    });
  });

  it("does not download uv again when its folder is already there", async () => {
    const rig = new Rig();
    rig.handlers.check = ({ proc }) => proc.exit(1, "ImportError");
    expect(failed(await rig.mp.ensure("selection")).reason).toBe("install_failed");
    expect(rig.download).toHaveBeenCalledTimes(1);

    rig.clock.advance(2 * MIN);
    rig.handlers.check = ({ proc }) => proc.exit(0);
    expect(await rig.mp.ensure("manual")).toMatchObject({ state: "ready" });
    expect(rig.download).toHaveBeenCalledTimes(1);
  });

  it("calls onChange at most five times in an attempt", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    expect(rig.changes.length).toBeLessThanOrEqual(5);
    const failing = new Rig();
    failing.handlers.install = ({ proc }) => proc.exit(1, "boom");
    await failing.mp.ensure("selection");
    expect(failing.changes.map((s) => s.state)).toEqual([
      "installing",
      "installing",
      "installing",
      "failed",
    ]);
  });

  it("answers status() from memory after a pass", async () => {
    const rig = new Rig();
    const status = await rig.mp.ensure("selection");
    expect(rig.mp.status()).toEqual(status);
  });
});

describe("ensure: a new pinned set", () => {
  it("builds beside the old environment and switches current only after the import check", async () => {
    const old = new Rig({ set: SET_A });
    await old.mp.ensure("selection");
    expect(readlinkSync(join(old.dir, "current"))).toBe(join("envs", SET_A.setId));

    const next = old.restart({ set: SET_B });
    let during: { link: string; envs: string[] } | undefined;
    next.handlers.check = ({ proc }) => {
      during = {
        link: readlinkSync(join(next.dir, "current")),
        envs: readdirSync(join(next.dir, "envs")).toSorted(),
      };
      proc.exit(0);
    };
    old.clock.advance(HOUR);
    const status = await next.mp.ensure("selection");

    expect(during).toEqual({
      link: join("envs", SET_A.setId),
      envs: [SET_A.setId, SET_B.setId].toSorted(),
    });
    expect(status).toMatchObject({ state: "ready", setId: SET_B.setId });
    expect(readlinkSync(join(next.dir, "current"))).toBe(join("envs", SET_B.setId));
    // The old environment goes after the switch.
    expect(readdirSync(join(next.dir, "envs"))).toEqual([SET_B.setId]);
    // The new set has its own count.
    const state = await next.state();
    expect(state.sets[SET_A.setId]?.attempts).toBe(1);
    expect(state.sets[SET_B.setId]?.attempts).toBe(1);
  });

  it("keeps the old environment and its link when the new one fails its check", async () => {
    const old = new Rig({ set: SET_A });
    await old.mp.ensure("selection");

    const next = old.restart({ set: SET_B });
    next.handlers.check = ({ proc }) => proc.exit(1, "ImportError: matplotlib");
    old.clock.advance(HOUR);
    const status = failed(await next.mp.ensure("selection"));

    expect(status.reason).toBe("install_failed");
    expect(status.message).toContain("ImportError: matplotlib");
    expect(readlinkSync(join(next.dir, "current"))).toBe(join("envs", SET_A.setId));
    expect(readdirSync(join(next.dir, "envs"))).toEqual([SET_A.setId]);
    expect(existsSync(join(next.dir, "tmp"))).toBe(false);
  });

  it("builds a new environment while the old one is the only thing ready", async () => {
    const old = new Rig({ set: SET_A });
    seedReady(old.dir, SET_A);
    // The new daemon's set is not ready, though current is: it installs.
    const next = old.restart({ set: SET_B });
    expect(await next.mp.ensure("bootstrap")).toMatchObject({ state: "ready", setId: SET_B.setId });
  });
});

/** After any failure: the partial environment and tmp/ are gone, the lock is released, an older current stays. */
async function expectCleaned(rig: Rig): Promise<void> {
  expect(existsSync(rig.envDir())).toBe(false);
  expect(existsSync(join(rig.dir, "tmp"))).toBe(false);
  expect(existsSync(installLockPath(rig.dir))).toBe(false);
  expect(existsSync(join(rig.dir, "current"))).toBe(false);
  expect(await rig.state()).toMatchObject({ sets: { [rig.set.setId]: { attempts: 1 } } });
}

describe("ensure: failures", () => {
  const venvFails = (output: string) => (rig: Rig) => {
    rig.handlers.venv = ({ proc }) => proc.exit(2, output);
  };
  const installFails = (output: string) => (rig: Rig) => {
    rig.handlers.install = ({ proc }) => proc.exit(1, output);
  };

  it.each<[string, (rig: Rig) => void, string, RegExp]>([
    [
      "an offline download of uv",
      (rig) =>
        rig.download.mockRejectedValue(new Error("download failed: fetch failed (ENOTFOUND)")),
      "offline",
      /Could not download uv: download failed: fetch failed/,
    ],
    [
      "a uv archive that does not match its hash",
      (rig) => rig.download.mockRejectedValue(new ChecksumMismatchError("aa", "bb")),
      "checksum_mismatch",
      /not the pinned file: checksum mismatch/,
    ],
    [
      "a full disk while downloading",
      (rig) =>
        rig.download.mockRejectedValue(
          new Error("download failed: ENOSPC: no space left on device, write", {
            cause: Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }),
          }),
        ),
      "no_space",
      /ENOSPC/,
    ],
    [
      "a broken archive",
      (rig) =>
        rig.download.mockImplementation(async (_a, file) => {
          writeFileSync(file, "not a tarball");
        }),
      "install_failed",
      /Could not unpack uv/,
    ],
    [
      "an archive without uv",
      (rig) =>
        rig.download.mockImplementation(async (_a, file) => {
          writeFileSync(file, buildTarGz([{ name: "readme", content: "x" }]));
        }),
      "install_failed",
      /holds no/,
    ],
    [
      "uv that cannot create the environment",
      venvFails("error: No interpreter found for Python 3.13.18"),
      "install_failed",
      /No interpreter found/,
    ],
    [
      "uv that cannot reach the network for the interpreter",
      venvFails(
        "error: Failed to download Python 3.13.18\n  Caused by: error sending request for url (https://github.com/x)\n  Caused by: client error (Connect)",
      ),
      "offline",
      /error sending request/,
    ],
    [
      "uv that cannot reach PyPI",
      installFails(
        "error: Failed to fetch: `https://pypi.org/simple/numpy/`\n  Caused by: Request failed after 2 retries\n  Caused by: dns error",
      ),
      "offline",
      /Request failed after 2 retries/,
    ],
    [
      "a disk that fills while installing",
      installFails(
        "error: failed to write file\n  Caused by: No space left on device (os error 28)",
      ),
      "no_space",
      /os error 28/,
    ],
    [
      "a quota that is reached",
      installFails("error: Disk quota exceeded (os error 122)"),
      "no_space",
      /quota/,
    ],
    [
      "a requirement with no wheel (nothing is compiled)",
      installFails(
        "error: Distribution `foo==1.0` can't be installed because building source distributions is disabled (`--no-build`)",
      ),
      "install_failed",
      /source distributions is disabled/,
    ],
    [
      "a hash that does not match",
      installFails("error: Hash mismatch for `numpy==2.0.0`"),
      "install_failed",
      /Hash mismatch/,
    ],
    [
      "an interpreter that cannot import the packages",
      (rig) => {
        rig.handlers.check = ({ proc }) =>
          proc.exit(1, "ModuleNotFoundError: No module named 'pandas'");
      },
      "install_failed",
      /No module named 'pandas'/,
    ],
    [
      "a uv that cannot start",
      (rig) => {
        rig.handlers.venv = ({ proc }) => proc.fail(new Error("spawn Unknown system error -8"));
      },
      "install_failed",
      /Could not start uv/,
    ],
    [
      "a uv that is killed by a signal",
      (rig) => {
        rig.handlers.install = ({ proc }) => proc.signalGroup("SIGKILL");
      },
      "install_failed",
      /was stopped by SIGKILL/,
    ],
  ])("%s", async (_name, arrange, reason, message) => {
    const rig = new Rig();
    arrange(rig);
    const status = failed(await rig.mp.ensure("selection"));

    expect(status.reason).toBe(reason);
    expect(status.message).toMatch(message);
    await expectCleaned(rig);
    expect(await rig.state()).toMatchObject({
      sets: { [rig.set.setId]: { result: { ok: false, reason } } },
    });
    expect(rig.mp.status()).toEqual(status);
  });

  it("shows the hand-run command: the two uv steps, the pinned uv once it is unpacked", async () => {
    const early = new Rig();
    early.download.mockRejectedValue(new Error("download failed: fetch failed"));
    const before = failed(await early.mp.ensure("selection"));
    expect(before.command).toBe(
      [
        `UV_PYTHON_INSTALL_DIR=${join(early.dir, "interpreters")} uv venv --no-project --managed-python --python ${early.set.pythonVersion} ${early.envDir()}`,
        `uv pip install --python ${join(early.envDir(), "bin", "python")} --require-hashes --no-build -r /opt/pi-studio/requirements.lock`,
      ].join(" && "),
    );

    const late = new Rig();
    late.handlers.install = ({ proc }) => proc.exit(1, "error");
    const after = failed(await late.mp.ensure("selection"));
    const uv = join(late.dir, "uv", UV_VERSION, "uv");
    expect(after.command).toContain(`${uv} venv`);
    expect(after.command).toContain(`&& ${uv} pip install`);
  });

  it("quotes paths with spaces in the command", async () => {
    const home = join(mkdirTemp(), "my home");
    mkdirSync(home);
    const rig = new Rig({ home });
    rig.handlers.install = ({ proc }) => proc.exit(1, "error");
    const status = failed(await rig.mp.ensure("selection"));
    expect(status.command).toContain(`'${join(rig.dir, "interpreters")}'`);
  });

  it("redacts credentials and keeps only the end of a long output", async () => {
    const rig = new Rig();
    const noise = "x".repeat(MESSAGE_MAX_CHARS * 3);
    rig.handlers.install = ({ proc }) =>
      proc.exit(
        1,
        `${noise}\nerror: proxy https://user:s3cret@proxy.example:3128/ refused\nlast line`,
      );
    const status = failed(await rig.mp.ensure("selection"));
    expect(status.message).not.toContain("s3cret");
    expect(status.message).toContain("https://proxy.example:3128/ refused");
    expect(status.message.endsWith("last line")).toBe(true);
    expect(status.message.length).toBeLessThanOrEqual(MESSAGE_MAX_CHARS);
  });

  it("starts no uv after a failed download of the hash-checked archive: nothing is unpacked or run", async () => {
    const rig = new Rig();
    rig.download.mockRejectedValue(new ChecksumMismatchError("expected", "actual"));
    const status = failed(await rig.mp.ensure("bootstrap"));
    expect(status.reason).toBe("checksum_mismatch");
    expect(rig.uv).toEqual([]);
    expect(rig.of("check")).toEqual([]);
    expect(existsSync(join(rig.dir, "uv"))).toBe(false);
    // No automatic attempt follows, however long it has been.
    for (const days of [1, 30, 400]) {
      rig.clock.advance(days * 24 * HOUR);
      const again = rig.restart();
      expect(failed(await again.mp.ensure("bootstrap")).reason).toBe("checksum_mismatch");
      expect(again.download).not.toHaveBeenCalled();
    }
  });
});

describe("ensure: time limits", () => {
  /** A uv step that never ends on its own; SIGTERM ends it. */
  const hang = (kind: "venv" | "install") => (rig: Rig) => {
    rig.handlers[kind] = ({ proc }) => {
      proc.dieOn.delete("SIGTERM");
    };
  };

  it("stops a step that runs 10 minutes: SIGTERM to the group, SIGKILL 5 s later", async () => {
    const rig = new Rig();
    hang("install")(rig);
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("install").length === 1);
    const [install] = rig.of("install");

    rig.clock.advance(STEP_LIMIT_MS - 1);
    expect(install?.proc.signals).toEqual([]);
    rig.clock.advance(1);
    expect(install?.proc.signals).toEqual(["SIGTERM"]);
    rig.clock.advance(KILL_GRACE_MS - 1);
    expect(install?.proc.signals).toEqual(["SIGTERM"]);
    rig.clock.advance(1);
    expect(install?.proc.signals).toEqual(["SIGTERM", "SIGKILL"]);

    const status = failed(await pending);
    expect(status.reason).toBe("install_failed");
    expect(status.message).toContain("time limit");
    expect(existsSync(rig.envDir())).toBe(false);
    expect(rig.clock.pending).toBe(0);
  });

  it("gives a step that ends on SIGTERM no SIGKILL", async () => {
    const rig = new Rig();
    rig.handlers.venv = () => undefined;
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("venv").length === 1);
    rig.clock.advance(STEP_LIMIT_MS);
    await pending;
    expect(rig.of("venv")[0]?.proc.signals).toEqual(["SIGTERM"]);
  });

  it("holds all steps to 20 minutes: a late step gets what is left", async () => {
    const rig = new Rig();
    // The tool step is not a process, so the 8 minutes before `python` come from the venv step; the
    // remaining step then has 20 - 17 = 3 minutes, not 10.
    rig.handlers.venv = (spawned) => {
      rig.clock.advance(17 * MIN);
      defaultHandlers.venv(spawned);
    };
    hang("install")(rig);
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("install").length === 1);
    const [install] = rig.of("install");

    rig.clock.advance(3 * MIN - 1);
    expect(install?.proc.signals).toEqual([]);
    rig.clock.advance(1);
    expect(install?.proc.signals).toEqual(["SIGTERM"]);
    rig.clock.advance(KILL_GRACE_MS);
    expect(failed(await pending).reason).toBe("install_failed");
    expect(TOTAL_LIMIT_MS).toBe(20 * MIN);
  });

  it("starts no step once the 20 minutes are gone", async () => {
    const rig = new Rig();
    rig.handlers.venv = (spawned) => {
      rig.clock.advance(TOTAL_LIMIT_MS);
      defaultHandlers.venv(spawned);
    };
    const status = failed(await rig.mp.ensure("selection"));
    expect(status.message).toContain("20 minutes");
    expect(rig.of("install")).toEqual([]);
  });

  it("limits the import check to 60 s", async () => {
    const rig = new Rig();
    rig.handlers.check = ({ proc }) => proc.dieOn.delete("SIGTERM");
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("check").length === 1);
    rig.clock.advance(CHECK_TIMEOUT_MS);
    expect(rig.of("check")[0]?.proc.signals).toEqual(["SIGTERM"]);
    rig.clock.advance(KILL_GRACE_MS);
    expect(failed(await pending).message).toContain("the import check was stopped");
  });

  it("stops waiting for the download at 10 minutes even when the download ignores its signal", async () => {
    const rig = new Rig();
    rig.download.mockImplementation(() => new Promise(() => undefined));
    const pending = rig.mp.ensure("selection");
    await until(() => rig.download.mock.calls.length === 1);
    rig.clock.advance(STEP_LIMIT_MS);
    const status = failed(await pending);
    expect(status.reason).toBe("install_failed");
    expect(status.message).toContain("ran longer than 10 minutes");
    expect(rig.download.mock.calls[0]?.[2].aborted).toBe(true);
  });

  it("gives up on a uv that survives SIGKILL: no cleanup, the lock stays with its pid", async () => {
    const rig = new Rig();
    rig.handlers.install = ({ proc }) => {
      proc.dieOn.clear();
    };
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("install").length === 1);
    const [install] = rig.of("install");
    rig.clock.advance(STEP_LIMIT_MS);
    rig.clock.advance(KILL_GRACE_MS);
    rig.clock.advance(ABANDON_WAIT_MS);

    const status = failed(await pending);
    expect(status.reason).toBe("install_failed");
    expect(status.message).toContain("did not stop after SIGKILL");
    expect(install?.proc.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(existsSync(installLockPath(rig.dir))).toBe(true);

    // The next daemon sees a live uv and starts nothing beside it.
    rig.alive.add(install?.proc.pid ?? 0);
    const next = rig.restart({ pid: DAEMON_PID + 1 });
    next.alive.add(install?.proc.pid ?? 0);
    expect(await next.mp.ensure("manual")).toEqual({ state: "installing" });
    expect(next.uv).toEqual([]);
  });
});

describe("ensure: one at a time", () => {
  it("spawns uv once for five concurrent calls that all get one answer", async () => {
    const rig = new Rig();
    rig.handlers.install = ({ proc }) => proc.exit(1, "boom");
    const answers = await Promise.all(
      (["bootstrap", "selection", "manual", "selection", "manual"] as const).map((reason) =>
        rig.mp.ensure(reason),
      ),
    );
    expect(rig.uv.filter((s) => s.kind === "install")).toHaveLength(1);
    expect(rig.of("venv")).toHaveLength(1);
    expect(rig.download).toHaveBeenCalledTimes(1);
    expect(new Set(answers).size).toBe(1);
    expect(failed(answers[0] as PythonStatus).reason).toBe("install_failed");
  });

  it("answers five sync requests queued behind a failing install with its recorded failure", async () => {
    const rig = new Rig();
    rig.handlers.install = ({ proc }) => proc.exit(1, "boom");
    const first = failed(await rig.mp.ensure("selection"));
    const spawnedAfterFirst = rig.spawned.length;
    for (const reason of ["selection", "manual", "bootstrap", "manual", "selection"] as const) {
      const again = failed(await rig.mp.ensure(reason));
      expect(again.reason).toBe(first.reason);
      expect(again.message).toBe(first.message);
    }
    expect(rig.spawned).toHaveLength(spawnedAfterFirst);
    expect(rig.download).toHaveBeenCalledTimes(1);
  });

  it("lets a new pass start once the running one has ended", async () => {
    const rig = new Rig();
    const first = rig.mp.ensure("selection");
    await first;
    // Ready now: the next call is a plain read.
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
    expect(rig.download).toHaveBeenCalledTimes(1);
  });
});

describe("ensure: retries across restarts", () => {
  it("offline: the second attempt waits an hour, and a restart in a loop starts nothing", async () => {
    const first = new Rig();
    first.download.mockRejectedValue(new Error("download failed: fetch failed"));
    expect(failed(await first.mp.ensure("bootstrap")).reason).toBe("offline");

    for (let restart = 0; restart < 10; restart++) {
      first.clock.advance(5 * SEC);
      const next = first.restart();
      const status = failed(await next.mp.ensure("bootstrap"));
      expect(status.reason).toBe("offline");
      expect(status.retryAt).toBe(new Date(T0 + HOUR).toISOString());
      expect(next.download).not.toHaveBeenCalled();
    }

    first.clock.advance(HOUR);
    const later = first.restart();
    expect(await later.mp.ensure("bootstrap")).toMatchObject({ state: "ready" });
    expect((await later.state()).sets[later.set.setId]?.attempts).toBe(2);
  });

  it("manual: a second Try again within 60 s of the end of the last attempt is refused", async () => {
    const rig = new Rig();
    rig.handlers.install = ({ proc }) => proc.exit(1, "boom");
    await rig.mp.ensure("manual");
    rig.clock.advance(59 * SEC);
    expect(failed(await rig.mp.ensure("manual")).reason).toBe("install_failed");
    expect(rig.of("venv")).toHaveLength(1);
    rig.clock.advance(2 * SEC);
    rig.handlers.install = ({ proc }) => proc.exit(0);
    expect(await rig.mp.ensure("manual")).toMatchObject({ state: "ready" });
  });

  it("a manual pass over a ready environment checks it, and rebuilds one that no longer imports", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    expect(rig.of("check")).toHaveLength(1);

    // Not damaged: one check, no rebuild.
    rig.clock.advance(HOUR);
    expect(await rig.mp.ensure("manual")).toMatchObject({ state: "ready" });
    expect(rig.of("check")).toHaveLength(2);
    expect(rig.of("venv")).toHaveLength(1);
    // An automatic pass never runs the check.
    await rig.mp.ensure("bootstrap");
    expect(rig.of("check")).toHaveLength(2);

    // Damaged by hand: the check fails and the environment is rebuilt.
    let failures = 1;
    rig.handlers.check = ({ proc }) => proc.exit(failures-- > 0 ? 1 : 0, "ImportError");
    rig.clock.advance(HOUR);
    expect(await rig.mp.ensure("manual")).toMatchObject({ state: "ready" });
    expect(rig.of("venv")).toHaveLength(2);
    expect(existsSync(join(rig.dir, "tmp"))).toBe(false);
  });
});

describe("stop() and remove()", () => {
  it("stop() stops a running uv group and records no result, so the next start reads interrupted", async () => {
    const rig = new Rig();
    rig.handlers.install = () => undefined;
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("install").length === 1);
    const [install] = rig.of("install");

    await rig.mp.stop();

    expect(install?.proc.signals).toEqual(["SIGTERM"]);
    const status = failed(await pending);
    expect(status.reason).toBe("interrupted");
    expect(existsSync(installLockPath(rig.dir))).toBe(false);
    const record = (await rig.state()).sets[rig.set.setId];
    expect(record).toMatchObject({ attempts: 1 });
    expect(record?.result).toBeUndefined();
    expect(rig.clock.pending).toBe(0);

    // A pass after stop() does nothing.
    expect(failed(await rig.mp.ensure("manual")).reason).toBe("interrupted");
    expect(rig.of("install")).toHaveLength(1);

    // The next daemon waits like it does for any interrupted attempt.
    rig.clock.advance(5 * SEC);
    const next = rig.restart();
    const again = failed(await next.mp.ensure("bootstrap"));
    expect(again.reason).toBe("interrupted");
    expect(next.uv).toEqual([]);
  });

  it("stop() ends a download that is running", async () => {
    const rig = new Rig();
    rig.download.mockImplementation(() => new Promise(() => undefined));
    const pending = rig.mp.ensure("selection");
    await until(() => rig.download.mock.calls.length === 1);
    await rig.mp.stop();
    expect(failed(await pending).reason).toBe("interrupted");
    expect(rig.uv).toEqual([]);
  });

  it("remove() deletes python/ whole and clears the state", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    expect(existsSync(rig.dir)).toBe(true);
    await rig.mp.remove();
    expect(existsSync(rig.dir)).toBe(false);
    expect(rig.mp.status()).toBeNull();
    // Removing what is not there is fine.
    await rig.mp.remove();
  });

  it("remove() stops a running uv first", async () => {
    const rig = new Rig();
    rig.handlers.install = () => undefined;
    const pending = rig.mp.ensure("selection");
    await until(() => rig.of("install").length === 1);
    await rig.mp.remove();
    expect(rig.of("install")[0]?.proc.signals).toEqual(["SIGTERM"]);
    expect(failed(await pending).reason).toBe("interrupted");
    expect(existsSync(rig.dir)).toBe(false);
  });

  it("keeps a toggle loop bounded: the attempt record and the floor survive remove()", async () => {
    const rig = new Rig();
    rig.download.mockRejectedValue(new Error("download failed: fetch failed"));
    expect(failed(await rig.mp.ensure("selection")).reason).toBe("offline");
    expect(rig.download).toHaveBeenCalledTimes(1);

    for (let toggle = 0; toggle < 5; toggle++) {
      await rig.mp.remove();
      expect(existsSync(rig.dir)).toBe(false);
      rig.clock.advance(30 * SEC);
      const status = failed(await rig.mp.ensure("selection"));
      expect(status.reason).toBe("offline");
      expect(rig.download).toHaveBeenCalledTimes(1);
    }
    // The count survives too: the second attempt still waits for its hour.
    rig.clock.advance(20 * MIN);
    await rig.mp.remove();
    expect(failed(await rig.mp.ensure("selection")).retryAt).toBe(
      new Date(T0 + HOUR).toISOString(),
    );

    rig.clock.advance(HOUR);
    rig.download.mockImplementation(async (_a, file) => {
      writeFileSync(file, buildTarGz([{ name: UV_ENTRY, content: "#!/bin/sh\n", mode: 0o755 }]));
    });
    await rig.mp.remove();
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
    expect((await rig.state()).sets[rig.set.setId]?.attempts).toBe(2);
  });

  it("lets a pack that was installed and then deselected be selected again after 10 minutes", async () => {
    const rig = new Rig();
    await rig.mp.ensure("selection");
    await rig.mp.remove();

    // At once: the floor between attempts.
    rig.clock.advance(5 * MIN);
    expect(failed(await rig.mp.ensure("selection")).reason).toBe("interrupted");
    expect(rig.download).toHaveBeenCalledTimes(1);

    // Not an hour: a removal the user asked for is not a loss to retry on the table's waits.
    rig.clock.advance(5 * MIN);
    expect(await rig.mp.ensure("selection")).toMatchObject({ state: "ready" });
    expect(rig.download).toHaveBeenCalledTimes(2);
    expect((await rig.state()).sets[rig.set.setId]?.attempts).toBe(1);
  });
});

describe("uses files, not memory, across daemons", () => {
  it("reads the recorded state of an earlier daemon from state.json", async () => {
    const rig = new Rig();
    await recordAttemptStart(rig.dir, rig.set.setId, T0 - 3 * HOUR, silentLogger());
    await recordResult(
      rig.dir,
      rig.set.setId,
      fail("install_failed", "earlier"),
      T0 - 3 * HOUR + MIN,
      silentLogger(),
    );
    const status = failed(await rig.mp.ensure("bootstrap"));
    expect(status).toMatchObject({ reason: "install_failed", message: "earlier" });
    expect(rig.spawned).toEqual([]);
  });
});
