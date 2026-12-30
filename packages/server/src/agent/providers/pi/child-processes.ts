import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename } from "node:path";
import { npxProcessTitle } from "./npx-process-title.js";

/**
 * The idle reaper's child check (features/daemon-performance.md § A4, features/mcp-servers.md
 * § Reaper, D16/D26): whether a Pi process has child processes **other than its own enabled stdio
 * MCP servers**. Pi starts every enabled stdio server in every Pi process, so a plain "has
 * children" rule would keep every idle agent alive forever once one global stdio server exists.
 *
 * Direct children are read with their argv — Linux: `pgrep -P <pid>` for the pids and
 * `/proc/<child>/cmdline` (NUL-split) for the argv; macOS: `ps -A -o pid=,ppid=,args=` filtered by
 * ppid, argv split on spaces — and a child that matches none of the enabled stdio entries blocks.
 * Any read failure (no `pgrep`/`ps`, Windows, an unreadable argv, no pid) answers `true`: a miss
 * keeps the process, as before.
 */

/** One enabled, valid stdio entry, shaped like `mcp/`'s `EnabledStdioEntry`. `agent/` never imports
 * `mcp/`: the daemon injects a getter answering these, and this module consumes them structurally. */
export interface StdioEntryLike {
  name: string;
  command: string;
  args: readonly string[];
}

/** Runs `pgrep -P <pid>` and resolves with its exit status and stdout (the child pids, one per
 * line); rejects when it cannot be started. */
export type PgrepRunner = (pid: number) => Promise<{ status: number; stdout: string }>;

/** Runs `ps -A -o pid=,ppid=,args=` and resolves with its stdout; rejects when it cannot be started. */
export type PsRunner = () => Promise<string>;

/** Reads one process's argv; `[]` for a process without one (a zombie). Rejects when it cannot be read. */
export type CmdlineReader = (pid: number) => Promise<string[]>;

/** One direct child of the checked process: its pid and argv. */
export interface DirectChild {
  pid: number;
  argv: string[];
}

/** Whether the "cannot check" warning was already written; shared by every check of the daemon. */
export interface WarnOnce {
  done: boolean;
}

export interface ChildProcessCheckDeps {
  /** Injected for tests; defaults to the real `pgrep -P`. */
  run?: PgrepRunner;
  /** Injected for tests; defaults to the real `ps -A -o pid=,ppid=,args=` (macOS). */
  ps?: PsRunner;
  /** Injected for tests; defaults to reading `/proc/<pid>/cmdline` (Linux). */
  readCmdline?: CmdlineReader;
  platform?: NodeJS.Platform;
  logger?: Pick<Console, "warn">;
  warned?: WarnOnce;
  /**
   * The enabled stdio MCP entries the direct children are matched against. Defaults to none, which
   * keeps the plain "any child blocks" rule. The daemon injects the `mcp.json` reader.
   */
  enabledStdioEntries?: () => Promise<readonly StdioEntryLike[]>;
  /** Home the entries' leading `~/` expands against; defaults to the daemon user's home. */
  home?: string;
}

const daemonWarned: WarnOnce = { done: false };

export const runPgrep: PgrepRunner = (pid) => execText("pgrep", ["-P", String(pid)]);

const runPs: PsRunner = async () => (await execText("ps", ["-A", "-o", "pid=,ppid=,args="])).stdout;

function execText(file: string, args: string[]): Promise<{ status: number; stdout: string }> {
  const { promise, resolve, reject } = Promise.withResolvers<{ status: number; stdout: string }>();
  execFile(file, args, { windowsHide: true, maxBuffer: 1 << 20 }, (error, stdout) => {
    if (error === null) resolve({ status: 0, stdout });
    // A non-zero status is `error.code` as a number; a failure to start it is a string (`ENOENT`).
    else if (typeof error.code === "number") resolve({ status: error.code, stdout });
    else reject(error);
  });
  return promise;
}

/** Reads `/proc/<pid>/cmdline` and NUL-splits it; an empty argv (a zombie) is a successful read. */
export const readProcCmdline: CmdlineReader = async (pid) => {
  const bytes = await readFile(`/proc/${pid}/cmdline`);
  if (bytes.length === 0) return [];
  const parts = bytes.toString("utf8").split("\0");
  // Only the final NUL terminates argv. Interior NULs can be real empty arguments.
  if (parts.at(-1) === "") parts.pop();
  // process.title overwrites the original argv memory and NUL-pads the unused bytes.
  if (parts[0]?.startsWith("npm exec ") && parts.slice(1).every((part) => part === "")) {
    return [parts[0]];
  }
  return parts;
};

/**
 * Direct children of `pid` on Linux: pids from `pgrep -P <pid>`, argv from `/proc/<child>/cmdline`.
 * Throws when the pids cannot be listed (`pgrep` missing, an exit status other than 0 or 1) or any
 * argv cannot be read — the caller answers `true` (the child keeps the process).
 */
export async function linuxDirectChildren(
  pid: number,
  deps: { run: PgrepRunner; readCmdline: CmdlineReader },
): Promise<DirectChild[]> {
  const { status, stdout } = await deps.run(pid);
  if (status !== 0 && status !== 1) {
    throw new Error(`pgrep exited with status ${status}`);
  }
  const pids = stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => Number(line));
  if (pids.some((child) => !Number.isInteger(child) || child <= 0)) {
    throw new Error("pgrep printed a pid that is not a number");
  }
  // `pgrep` exits 0 only when it matched at least one pid; anything else cannot be told.
  if (status === 0 && pids.length === 0) {
    throw new Error("pgrep exited with status 0 but printed no pid");
  }
  const children: DirectChild[] = [];
  for (const child of pids) {
    children.push({ pid: child, argv: await deps.readCmdline(child) });
  }
  return children;
}

/**
 * Direct children of `pid` on macOS: `ps -A -o pid=,ppid=,args=` filtered by ppid, argv split on
 * spaces. Throws when `ps` cannot run or a row cannot be parsed — the caller answers `true`.
 */
export async function macDirectChildren(pid: number, run: PsRunner): Promise<DirectChild[]> {
  const stdout = await run();
  const children: DirectChild[] = [];
  for (const line of stdout.split("\n")) {
    const tokens = line
      .trim()
      .split(/\s+/)
      .filter((token) => token.length > 0);
    if (tokens.length === 0) continue;
    if (tokens.length < 2) throw new Error(`ps printed a row without two pids: ${line.trim()}`);
    const rowPid = Number(tokens[0]);
    const ppid = Number(tokens[1]);
    if (!Number.isInteger(rowPid) || !Number.isInteger(ppid)) {
      throw new Error(`ps printed a row whose pids are not numbers: ${line.trim()}`);
    }
    if (ppid !== pid) continue;
    children.push({ pid: rowPid, argv: tokens.slice(2) });
  }
  return children;
}

/** Expands a leading `~/` against `home` (Pi expands the same entries the same way at spawn). */
export function expandHomePath(value: string, home: string): string {
  if (value.startsWith("~/")) return `${home}/${value.slice(2)}`;
  return value;
}

/**
 * Whether one child argv is one enabled stdio entry (D26, the argv-tail rule). The command itself
 * often does not appear in the child's argv — npm rewrites `npx` to `npm exec <positionals>`, a shebang
 * script as `python3 /path …` — so the rule matches on the **tail**: the entry's `args` (after `~/`
 * expansion) must end the argv, and an element before that tail must be the command (its basename
 * starting with the command's basename). npm's single rewritten title is compared in full after
 * mirroring npm's leading option parsing and credential redaction (npx-process-title.ts). With
 * empty `args`, match the command itself or an interpreter, optional flags and the script path
 * (never an eval/command helper whose argv merely mentions it).
 *
 * Two argv shapes need the tail's basename, not the raw string: the shebang/npx shape (the entry's
 * `command` replaced by an interpreter plus the resolved script path) and the shape where the
 * command **exec'd itself away** (`uvx mcp-x` runs as `python3 /…/mcp-x`): there the entry's first
 * arg is now the running script's path, no trace of the command is left in the argv, and the
 * basename match on that first arg is the only identity left — the command guard cannot apply, so
 * that shape additionally requires the element before the tail to be a Python interpreter (how
 * `uv` runs a tool). A child that is *literally* the first arg (`bash -c "mcp-x"`) still needs
 * the guard.
 *
 * On macOS the argv comes from splitting `ps`'s space-joined `args=` string, so the tail
 * comparison is between space-joined strings: the re-joined argv must end with the space-joined
 * `args` (an arg containing a space splits apart, so the element-wise comparison cannot see it).
 */
export function matchesMcpEntry(
  argv: readonly string[],
  entry: StdioEntryLike,
  home: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (argv.length === 0) return false;
  const args = entry.args.map((arg) => expandHomePath(arg, home));
  const cmd = basename(expandHomePath(entry.command, home));
  // npm replaces npx's entire argv with one title, omitting its own leading options.
  // Compare the whole title, never a suffix: an unrelated npm command must still block.
  if (cmd === "npx") {
    const title = platform === "darwin" ? argv.join(" ") : argv.length === 1 ? argv[0] : undefined;
    if (title?.startsWith("npm exec ")) {
      const expected = npxProcessTitle(args);
      // ps loses argument boundaries and collapses whitespace in macDirectChildren's splitter.
      return (
        expected !== undefined &&
        title === (platform === "darwin" ? expected.split(/\s+/).join(" ") : expected)
      );
    }
  }
  if (args.length === 0) {
    if (basename(argv[0] as string) === cmd) return true;
    // The kernel replaces a shebang command with its interpreter and the script path.
    // No prefix match here: helpers or another script with a similar name must block.
    const script = argv.at(-1);
    const interpreter = basename(argv[0] as string);
    const shell = /^(?:sh|bash|dash|zsh)$/.test(interpreter);
    return (
      argv.length >= 2 &&
      argv
        .slice(1, -1)
        .every(
          (arg) =>
            arg.startsWith("-") &&
            !(shell
              ? /^(?:--command(?:=|$)|-[^-]*c)/.test(arg)
              : /^(?:--(?:eval|print|command|module)(?:=|$)|-[epcm])/.test(arg)),
        ) &&
      /^(?:node(?:js)?|python(?:\d+(?:\.\d+)*)?|ruby|perl|sh|bash|dash|zsh)$/.test(
        basename(argv[0] as string),
      ) &&
      script !== undefined &&
      (entry.command.includes("/")
        ? script === expandHomePath(entry.command, home)
        : basename(script) === cmd)
    );
  }
  if (argv.length < args.length) return false;
  const tail = argv.slice(argv.length - args.length);
  const head = argv.slice(0, argv.length - args.length);
  const elementTail = tail.every(
    (element, i) => element === args[i] || basename(element) === args[i],
  );
  const joined = argv.join(" ");
  const spaceJoinedTail =
    platform === "darwin" && (joined === args.join(" ") || joined.endsWith(` ${args.join(" ")}`));
  if (!elementTail && !spaceJoinedTail) return false;
  if (head.some((element) => basename(element).startsWith(cmd))) return true;
  // The command was exec'd away (`uvx mcp-x` runs as `python3 /…/mcp-x`): no trace of the command
  // is left in the argv, and the entry's first arg is now the running script's path — matched by
  // basename only, so it is not literally present. What ties the argv to that shape is the Python
  // interpreter running the script; a literal child of another tool (`bash -c …`, `tail -f …`)
  // still needs the command guard above.
  return (
    head.length > 0 &&
    basename(head[head.length - 1] as string).startsWith("python") &&
    tail[0] !== args[0] &&
    basename(tail[0] as string) === args[0]
  );
}

/**
 * Builds the check the Pi session exposes as `hasBlockingChildProcesses`: `false` only when every
 * direct child matches one of the enabled stdio entries (or there are no children at all), `true`
 * when a child matches no entry, when a child's argv cannot be read, or when the check itself
 * cannot run (no pid, Windows, no `pgrep`/`ps`, an exit status other than 0 or 1, an unreadable
 * entries getter). The first "cannot check" answer of the daemon logs one warning naming the reason.
 */
export function createBlockingChildProcessCheck(
  deps: ChildProcessCheckDeps = {},
): (pid: number | undefined) => Promise<boolean> {
  const run = deps.run ?? runPgrep;
  const ps = deps.ps ?? runPs;
  const readCmdline = deps.readCmdline ?? readProcCmdline;
  const platform = deps.platform ?? process.platform;
  const home = deps.home ?? homedir();
  const warned = deps.warned ?? daemonWarned;
  const cannotCheck = (reason: string): true => {
    if (!warned.done) {
      warned.done = true;
      deps.logger?.warn(
        { reason },
        "cannot tell whether a pi process has child processes of its own; such processes are never closed for idleness",
      );
    }
    return true;
  };
  return async (pid) => {
    if (platform === "win32") return cannotCheck("pgrep is not available on Windows");
    if (pid === undefined) return cannotCheck("the pi process has no pid");
    let children: DirectChild[];
    try {
      children =
        platform === "darwin"
          ? await macDirectChildren(pid, ps)
          : await linuxDirectChildren(pid, { run, readCmdline });
    } catch (err) {
      return cannotCheck(
        `the direct children of the pi process could not be read: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (children.length === 0) return false;
    let entries: readonly StdioEntryLike[];
    try {
      entries = (await deps.enabledStdioEntries?.()) ?? [];
    } catch (err) {
      return cannotCheck(
        `the enabled MCP stdio entries could not be read: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    // No enabled stdio entry excuses nothing: every child blocks, exactly the old rule.
    if (entries.length === 0) return true;
    return children.some(
      (child) =>
        child.argv.length === 0 || // an argv that cannot be read keeps the process
        !entries.some((entry) => matchesMcpEntry(child.argv, entry, home, platform)),
    );
  };
}
