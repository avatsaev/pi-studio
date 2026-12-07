import { execFile } from "node:child_process";

/**
 * Whether a Pi process has child processes (a stdio MCP server, a helper an extension started), for
 * the idle reaper: an agent whose process has children is never closed for idleness
 * (features/daemon-performance.md § A3, A4). `pgrep -P <pid>` exists on Linux and macOS.
 */

/** Runs `pgrep -P <pid>` and resolves with its exit status; rejects when it cannot be started. */
export type PgrepRunner = (pid: number) => Promise<number>;

/** Whether the "cannot check" warning was already written; shared by every check of the daemon. */
export interface WarnOnce {
  done: boolean;
}

export interface ChildProcessCheckDeps {
  run?: PgrepRunner;
  platform?: NodeJS.Platform;
  logger?: Pick<Console, "warn">;
  warned?: WarnOnce;
}

const daemonWarned: WarnOnce = { done: false };

const runPgrep: PgrepRunner = (pid) => {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  execFile("pgrep", ["-P", String(pid)], { windowsHide: true }, (error) => {
    if (error === null) resolve(0);
    // A non-zero status is `error.code` as a number; a failure to start it is a string (`ENOENT`).
    else if (typeof error.code === "number") resolve(error.code);
    else reject(error);
  });
  return promise;
};

/**
 * Builds the check: `true` when the process has children or when that cannot be told (no pid, Windows,
 * no `pgrep`, an exit status other than 0 or 1), `false` only when `pgrep` found none. The first
 * "cannot check" answer of the daemon logs one warning naming the reason.
 */
export function createChildProcessCheck(
  deps: ChildProcessCheckDeps = {},
): (pid: number | undefined) => Promise<boolean> {
  const run = deps.run ?? runPgrep;
  const platform = deps.platform ?? process.platform;
  const warned = deps.warned ?? daemonWarned;
  const cannotCheck = (reason: string): true => {
    if (!warned.done) {
      warned.done = true;
      deps.logger?.warn(
        { reason },
        "cannot tell whether a pi process has child processes; such processes are never closed for idleness",
      );
    }
    return true;
  };
  return async (pid) => {
    if (platform === "win32") return cannotCheck("pgrep is not available on Windows");
    if (pid === undefined) return cannotCheck("the pi process has no pid");
    let status: number;
    try {
      status = await run(pid);
    } catch (err) {
      return cannotCheck(
        `pgrep could not run: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (status === 0) return true;
    if (status === 1) return false;
    return cannotCheck(`pgrep exited with status ${status}`);
  };
}
