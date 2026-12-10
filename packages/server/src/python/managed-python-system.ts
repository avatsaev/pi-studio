import { execFile, spawn } from "node:child_process";
import { statfs } from "node:fs/promises";
import { availableParallelism, freemem, loadavg, setPriority } from "node:os";

import which from "which";

import { downloadAsset } from "../update/binary-install.js";
import { processAlive } from "../update/process-wait.js";
import type {
  Clock,
  ExitStatus,
  PythonHost,
  PythonSeams,
  SpawnGroup,
  SpawnedProcess,
  UvDownload,
} from "./managed-python.js";

/**
 * The real seams of `ManagedPython` (swe/features/managed-python.md § Load safety): processes, the download, the
 * clock and the host's figures. The daemon builds `new ManagedPython({ ...systemSeams(), home, logger, managed })`.
 */

/** L6: the daemon's own download of uv: one attempt, streamed to disk, this long at most. */
export const UV_DOWNLOAD_LIMIT_MS = 5 * 60_000;
/** L10: a process's output is kept to its last 64 KiB. */
export const OUTPUT_TAIL_MAX = 64 * 1024;
/** How long a process's pipes may stay open after it exited (a child that kept them) before they are cut. */
const PIPE_GRACE_MS = 2_000;

/** The download of uv: HTTPS, SHA-256 against the pin, under the 5-minute limit and the caller's signal. */
export function createUvDownload(fetchFn: typeof fetch = fetch): UvDownload {
  return (archive, file, signal) => {
    const limited: typeof fetch = (input, init) =>
      fetchFn(input, {
        ...init,
        signal: AbortSignal.any([
          ...(init?.signal ? [init.signal] : []),
          signal,
          AbortSignal.timeout(UV_DOWNLOAD_LIMIT_MS),
        ]),
      });
    return downloadAsset(archive, file, limited);
  };
}

/**
 * The tail of a truncated stream starts mid-token, and a credential cut in two is no longer recognisable to the
 * redactor, so the leading partial token is dropped (credentials hold no whitespace).
 */
function wholeTokens(tail: string): string {
  const at = tail.search(/\s/);
  return at < 0 ? tail : tail.slice(at + 1);
}

/**
 * Starts `spec` as the leader of its own process group (so one signal reaches uv and everything it starts) at
 * `spec.niceness` (set right after the start; what it starts later inherits it), and keeps the last
 * {@link OUTPUT_TAIL_MAX} characters of its output.
 */
export const spawnGroup: SpawnGroup = (spec): SpawnedProcess => {
  const child = spawn(spec.command, [...spec.args], {
    cwd: spec.cwd,
    env: { ...spec.env },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pid = child.pid;
  if (pid !== undefined) {
    try {
      setPriority(pid, spec.niceness);
    } catch {
      // The process is already gone; its exit is reported below.
    }
  }

  let tail = "";
  let cut = false;
  const collect = (chunk: string): void => {
    tail += chunk;
    if (tail.length > OUTPUT_TAIL_MAX) {
      tail = tail.slice(-OUTPUT_TAIL_MAX);
      cut = true;
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);

  const { promise: exited, resolve, reject } = Promise.withResolvers<ExitStatus>();
  let settled = false;
  const finish = (status: ExitStatus): void => {
    if (settled) return;
    settled = true;
    resolve(status);
  };
  child.once("error", (error) => {
    if (settled) return;
    settled = true;
    reject(error);
  });
  // `close` (after the pipes ended), not `exit`: `exit` can fire while output is still unread. A child that kept
  // the pipes open after the leader died would hold `close` back, so the pipes are cut after a grace.
  child.once("close", (code, signal) => finish({ code, signal }));
  child.once("exit", (code, signal) => {
    setTimeout(() => {
      child.stdout.destroy();
      child.stderr.destroy();
      finish({ code, signal });
    }, PIPE_GRACE_MS).unref();
  });

  return {
    pid,
    exited,
    output: () => (cut ? wholeTokens(tail) : tail),
    signalGroup: (signal) => {
      if (pid === undefined) return;
      try {
        process.kill(-pid, signal);
      } catch {
        // The group is gone (ESRCH): nothing left to signal.
      }
    },
  };
};

export const systemClock: Clock = {
  now: () => Date.now(),
  after: (ms, fn) => {
    const timer = setTimeout(fn, ms);
    timer.unref();
    return () => clearTimeout(timer);
  },
};

/** The glibc version Node was started under, from its diagnostic report; `null` on musl and when it has none. */
function glibcFromReport(): string | null {
  try {
    const answer: unknown = process.report?.getReport();
    if (typeof answer !== "object" || answer === null || !("header" in answer)) return null;
    const header: unknown = answer.header;
    if (typeof header !== "object" || header === null || !("glibcVersionRuntime" in header)) {
      return null;
    }
    const version: unknown = header.glibcVersionRuntime;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** `getconf GNU_LIBC_VERSION` ("glibc 2.35"): for a runtime whose report has no glibc entry. */
function glibcFromGetconf(): Promise<string | null> {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  execFile("getconf", ["GNU_LIBC_VERSION"], { timeout: 5_000 }, (error, stdout) => {
    resolve(error ? null : (/^glibc (\d+\.\d+)/.exec(stdout.trim())?.[1] ?? null));
  });
  return promise;
}

/** The host's figures. `env` is the daemon's environment: its `PATH` finds `python3`. */
export function systemHost(env: NodeJS.ProcessEnv = process.env): PythonHost {
  let glibc: Promise<string | null> | undefined;
  return {
    platform: process.platform,
    arch: process.arch,
    glibc: () => {
      if (process.platform !== "linux") return Promise.resolve(null);
      const fromReport = glibcFromReport();
      glibc ??= fromReport !== null ? Promise.resolve(fromReport) : glibcFromGetconf();
      return glibc;
    },
    figures: () => ({
      load1: loadavg()[0] ?? 0,
      cpus: availableParallelism(),
      availableBytes: freemem(),
    }),
    freeBytes: async (path) => {
      const stats = await statfs(path);
      return stats.bavail * stats.bsize;
    },
    which: (name) => which(name, { nothrow: true, path: env.PATH ?? env.Path }),
  };
}

/** The production seams. `isAlive` is plain signal 0: `ManagedPython` itself never counts the daemon's own pid. */
export function systemSeams(env: NodeJS.ProcessEnv = process.env): PythonSeams {
  return {
    download: createUvDownload(),
    spawn: spawnGroup,
    clock: systemClock,
    host: systemHost(env),
    isAlive: processAlive,
  };
}
