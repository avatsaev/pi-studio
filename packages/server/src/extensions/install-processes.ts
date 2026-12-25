import { execFile, spawn } from "node:child_process";

import treeKill from "tree-kill";

import type { Logger } from "../logging/logger.js";
import { settlesWithin } from "../util/settles-within.js";
import type { InstallSpawn, InstallSpawnResult } from "./sync-executor.js";

/**
 * The install children of one service: `pi install`, `pi update --extensions` and the `skills` CLI.
 * `spawn` is the production {@link InstallSpawn} seam; it keeps the live children in a registry so
 * `stop()` can end them when the daemon stops (features/self-update.md § Shutdown) — a daemon that
 * exits must leave no `npm` or `git` behind.
 */

/** What `spawn` rejects with once `stop()` ran, and what a service rejects its queued work with. */
export function shuttingDownError(): Error {
  return new Error("the daemon is shutting down");
}

/**
 * The tail of a truncated stream starts mid-token, and a credential cut in two is no longer
 * recognisable to the redactor, so the leading partial token is dropped (credentials hold no
 * whitespace). A tail without any whitespace is kept as it is.
 */
function wholeTokens(tail: string): string {
  const at = tail.search(/\s/);
  return at < 0 ? tail : tail.slice(at + 1);
}

/** A child's stdout is drained (an unread pipe would block it) but only this tail is kept. */
const STDOUT_TAIL_MAX = 16_384;

export interface InstallProcessesOptions {
  logger?: Logger;
  /** Overridable for tests; defaults to 2 s. */
  graceMs?: number;
  /** Bytes of stdout tail kept per child (default 16 KiB). The MCP status runner raises this to
   *  1 MiB so a 1 000-tool `pi mcp list --json` still parses. */
  stdoutTailMaxBytes?: number;
}

/** Only this tail of a child's stderr is kept while it is collected: a runaway install cannot grow
 *  the daemon's memory. Larger than what a failure message stores, so redaction has context. */
const STDERR_TAIL_MAX = 65_536;
/** How long `stop()` waits for a child to exit after SIGTERM, then after SIGKILL. */
const STOP_GRACE_MS = 2_000;

/** One running child: its process tree can be signalled, and `exited` settles when it is gone. */
interface LiveInstall {
  pid: number | undefined;
  kill(signal: NodeJS.Signals): void;
  exited: Promise<void>;
}

/** Whether `pid` still exists (a zombie can still answer `kill(pid, 0)`, which is harmless here). */
function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function killPid(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone.
  }
}

/** Every process below `rootPid` right now, recursively (Unix only; [] when it cannot be read). */
async function listDescendantPids(rootPid: number | undefined): Promise<number[]> {
  if (rootPid === undefined || process.platform === "win32") return [];
  const table = await new Promise<string>((resolve) => {
    execFile("ps", ["-A", "-o", "pid=,ppid="], { windowsHide: true }, (error, stdout) => {
      resolve(error === null ? stdout : "");
    });
  });
  const childrenOf = new Map<number, number[]>();
  for (const line of table.split("\n")) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number);
    if (
      pid === undefined ||
      ppid === undefined ||
      !Number.isInteger(pid) ||
      !Number.isInteger(ppid)
    )
      continue;
    childrenOf.set(ppid, [...(childrenOf.get(ppid) ?? []), pid]);
  }
  const found: number[] = [];
  const queue = [rootPid];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const child of childrenOf.get(next) ?? []) {
      found.push(child);
      queue.push(child);
    }
  }
  return found;
}

/** Waits up to `ms` for every pid to go away; returns those still alive when the time ran out. */
async function waitForPidsGone(pids: readonly number[], ms: number): Promise<number[]> {
  if (pids.length === 0) return [];
  const deadline = Date.now() + ms;
  let alive = pids.filter(isPidAlive);
  while (alive.length > 0 && Date.now() < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    alive = alive.filter(isPidAlive);
  }
  return alive;
}

export class InstallProcesses {
  private readonly live = new Set<LiveInstall>();
  private readonly logger: Logger | undefined;
  private readonly graceMs: number;
  private readonly stdoutTailMaxBytes: number;
  private stopped = false;

  constructor(options: InstallProcessesOptions = {}) {
    this.logger = options.logger;
    this.graceMs = options.graceMs ?? STOP_GRACE_MS;
    this.stdoutTailMaxBytes = options.stdoutTailMaxBytes ?? STDOUT_TAIL_MAX;
  }

  /** Spawns `command`, keeps the tail of stderr (raw: the executor redacts what it stores), and
   *  kills the whole process tree on timeout rather than just the direct child, so a `pi install`
   *  that itself forked a build/postinstall step doesn't linger. Rejects once `stop()` ran. */
  readonly spawn: InstallSpawn = async ({ command, env, timeoutMs, cwd, signal }) => {
    if (this.stopped) throw shuttingDownError();
    if (signal?.aborted) throw new Error("the process was cancelled");
    const [bin, ...args] = command;
    const child = spawn(bin as string, args, { env, cwd, stdio: ["ignore", "pipe", "pipe"] });
    const result = Promise.withResolvers<InstallSpawnResult>();
    const exit = Promise.withResolvers<void>();
    const install: LiveInstall = {
      pid: child.pid,
      kill: (killSignal) => {
        if (child.pid !== undefined) treeKill(child.pid, killSignal, () => undefined);
        else child.kill(killSignal);
      },
      exited: exit.promise,
    };
    this.live.add(install);

    let stderr = "";
    let stderrCut = false;
    let stdout = "";
    let timedOut = false;
    let settled = false;

    const timer = setTimeout(() => {
      timedOut = true;
      install.kill("SIGKILL");
    }, timeoutMs);
    const onAbort = (): void => {
      if (!settled) install.kill("SIGKILL");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const end = (): void => {
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      this.live.delete(install);
      exit.resolve();
    };

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderr += chunk;
      if (stderr.length > STDERR_TAIL_MAX) {
        stderr = stderr.slice(-STDERR_TAIL_MAX);
        stderrCut = true;
      }
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = (stdout + chunk.toString("utf8")).slice(-this.stdoutTailMaxBytes);
    });

    child.on("error", (err) => {
      if (settled) return;
      end();
      result.reject(err);
    });

    // `close`, not `exit`: `exit` can fire while the child's pipes still hold unread output, which
    // would cut the last lines off the failure text.
    child.on("close", (code) => {
      if (settled) return;
      end();
      result.resolve({
        exitCode: code,
        stderr: stderrCut ? wholeTokens(stderr) : stderr,
        stdout,
        timedOut,
      });
    });
    return result.promise;
  };

  /**
   * Refuse new children and end the live ones: SIGTERM to each process tree, then SIGKILL to those
   * still running after the grace. Resolves once they have exited (or the SIGKILL wait ran out).
   * Children started outside this seam (the update helper) are not touched.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.all([...this.live].map((install) => this.terminate(install)));
  }

  private async terminate(install: LiveInstall): Promise<void> {
    // Record the descendants before SIGTERM: when `pi` exits on SIGTERM its MCP server children
    // are reparented, and a later tree-kill from `install.pid` can no longer find them.
    const descendants = await listDescendantPids(install.pid);
    const startedAt = Date.now();
    install.kill("SIGTERM");
    const childExited = await settlesWithin(install.exited, this.graceMs);
    const remaining = Math.max(0, this.graceMs - (Date.now() - startedAt));
    const surviving = await waitForPidsGone(descendants, remaining);
    if (childExited && surviving.length === 0) return;
    this.logger?.warn("an install process ignored SIGTERM: killed");
    if (!childExited) install.kill("SIGKILL");
    for (const pid of surviving) killPid(pid, "SIGKILL");
    await settlesWithin(install.exited, this.graceMs);
    await waitForPidsGone(surviving, this.graceMs);
  }
}
