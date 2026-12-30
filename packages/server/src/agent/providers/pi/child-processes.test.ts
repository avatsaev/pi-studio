import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { MockAgentClient } from "../mock/mock-provider.js";
import { PiAgentClient } from "./agent.js";
import {
  createBlockingChildProcessCheck,
  linuxDirectChildren,
  macDirectChildren,
  matchesMcpEntry,
  readProcCmdline,
  runPgrep,
  type CmdlineReader,
  type PgrepRunner,
  type PsRunner,
  type StdioEntryLike,
} from "./child-processes.js";
import { npxProcessTitle } from "./npx-process-title.js";
import { createProcessTransport } from "./rpc-transport.js";

import type { PiRpcTransport } from "./rpc-transport.js";

function warnings() {
  const calls: unknown[][] = [];
  return { calls, logger: { warn: (...args: unknown[]) => void calls.push(args) } };
}

/** A `pgrep -P` runner answering a fixed status (and empty stdout) per pid. */
function pgrepStatuses(outcomes: Record<number, number | Error>): PgrepRunner {
  return (pid) => {
    const outcome = outcomes[pid] as number | Error;
    return outcome instanceof Error
      ? Promise.reject(outcome)
      : Promise.resolve({ status: outcome, stdout: "" });
  };
}

const SERVER: StdioEntryLike = {
  name: "scope",
  command: "npx",
  args: ["-y", "@scope/server", "--flag"],
};

describe("createBlockingChildProcessCheck — the old boolean rule (no enabled entries)", () => {
  it("answers true for exit 0, false for exit 1, true for any other status or a runner that cannot start", async () => {
    const run = pgrepStatuses({ 10: 0, 11: 1, 12: 2, 13: new Error("spawn pgrep ENOENT") });
    const { logger } = warnings();
    const check = createBlockingChildProcessCheck({ run, logger, warned: { done: false } });

    expect(await check(10)).toBe(true);
    expect(await check(11)).toBe(false);
    expect(await check(12)).toBe(true);
    expect(await check(13)).toBe(true);
  });

  it("warns once, naming the reason, however many checks cannot be made", async () => {
    const { calls, logger } = warnings();
    const check = createBlockingChildProcessCheck({
      run: () => Promise.resolve({ status: 2, stdout: "" }),
      logger,
      warned: { done: false },
    });

    await check(1);
    await check(2);
    await check(undefined);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toEqual({
      reason: "the direct children of the pi process could not be read: pgrep exited with status 2",
    });
  });

  it("never warns for a definite answer", async () => {
    const answers = [
      { status: 0, stdout: "4242\n" },
      { status: 1, stdout: "" },
    ];
    const { calls, logger } = warnings();
    const check = createBlockingChildProcessCheck({
      run: () => Promise.resolve(answers.shift() as { status: number; stdout: string }),
      readCmdline: () => Promise.resolve(["node", "/…/npx-cli.js"]),
      logger,
      warned: { done: false },
    });

    await check(1);
    await check(1);

    expect(calls).toHaveLength(0);
  });

  it("answers true without running pgrep when there is no pid or on Windows", async () => {
    const run = vi.fn<PgrepRunner>(() => Promise.resolve({ status: 1, stdout: "" }));
    const { calls, logger } = warnings();
    const noPid = createBlockingChildProcessCheck({ run, logger, warned: { done: false } });
    const windows = createBlockingChildProcessCheck({
      run,
      logger,
      platform: "win32",
      warned: { done: false },
    });

    expect(await noPid(undefined)).toBe(true);
    expect(await windows(123)).toBe(true);

    expect(run).not.toHaveBeenCalled();
    expect(calls).toHaveLength(2);
  });

  it("answers true when the entries getter itself fails", async () => {
    const { calls, logger } = warnings();
    const check = createBlockingChildProcessCheck({
      run: () => Promise.resolve({ status: 0, stdout: "4242\n" }),
      readCmdline: () =>
        Promise.resolve(["node", "/…/npx-cli.js", "-y", "@scope/server", "--flag"]),
      enabledStdioEntries: () => Promise.reject(new Error("mcp.json exploded")),
      logger,
      warned: { done: false },
    });

    expect(await check(7)).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toEqual({
      reason: "the enabled MCP stdio entries could not be read: mcp.json exploded",
    });
  });
});

describe("matchesMcpEntry (D26)", () => {
  const HOME = "/home/user";

  it("matches an npx server: `npx -y @scope/server --flag` running as `node /…/npx-cli.js -y @scope/server --flag`", () => {
    expect(
      matchesMcpEntry(
        ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/server", "--flag"],
        SERVER,
        HOME,
      ),
    ).toBe(true);
  });

  it("matches a uvx server: `uvx mcp-x` running as `python3 /…/mcp-x` (the command exec'd itself away)", () => {
    const uvx: StdioEntryLike = { name: "x", command: "uvx", args: ["mcp-x"] };
    expect(matchesMcpEntry(["/usr/bin/python3", "/opt/venv/bin/mcp-x"], uvx, HOME)).toBe(true);
    // … with further args after the script, and under plain `uvx mcp-x` when uv does not exec.
    expect(
      matchesMcpEntry(
        ["/usr/bin/python3", "/opt/venv/bin/mcp-x", "--port", "9"],
        { ...uvx, args: ["mcp-x", "--port", "9"] },
        HOME,
      ),
    ).toBe(true);
    expect(matchesMcpEntry(["uvx", "mcp-x"], uvx, HOME)).toBe(true);
  });

  it("matches a command that is its own child: `docker run -i img` vs `docker run -i img`", () => {
    const docker: StdioEntryLike = { name: "img", command: "docker", args: ["run", "-i", "img"] };
    expect(matchesMcpEntry(["docker", "run", "-i", "img"], docker, HOME)).toBe(true);
  });

  it("matches a shebang script: the interpreter plus the script path sit before the entry's args", () => {
    const tool: StdioEntryLike = {
      name: "tool",
      command: "/home/user/bin/tool",
      args: ["--serve"],
    };
    // A direct `#!/usr/bin/python3` shebang …
    expect(
      matchesMcpEntry(["/usr/bin/python3", "/home/user/bin/tool", "--serve"], tool, HOME),
    ).toBe(true);
    // … and one going through `env`, which adds another head element.
    expect(
      matchesMcpEntry(["/usr/bin/env", "python3", "/home/user/bin/tool", "--serve"], tool, HOME),
    ).toBe(true);
  });

  it("matches empty args when the child is the command itself", () => {
    expect(
      matchesMcpEntry(
        ["/home/user/bin/server"],
        { name: "s", command: "/home/user/bin/server", args: [] },
        HOME,
      ),
    ).toBe(true);
    expect(
      matchesMcpEntry(["server"], { name: "s", command: "/home/user/bin/server", args: [] }, HOME),
    ).toBe(true);
    expect(
      matchesMcpEntry(
        ["node", "/home/user/bin/server"],
        { name: "s", command: "node", args: [] },
        HOME,
      ),
    ).toBe(true);
    expect(
      matchesMcpEntry(
        ["/home/user/bin/other"],
        { name: "s", command: "/home/user/bin/server", args: [] },
        HOME,
      ),
    ).toBe(false);
  });

  it("does not match a bash child", () => {
    // A bash-tool child runs through `bash -c …`; its argv ends with the whole command string.
    expect(matchesMcpEntry(["bash", "-c", "echo hello && sleep 100"], SERVER, HOME)).toBe(false);
    expect(
      matchesMcpEntry(
        ["bash", "-c", "mcp-x"],
        { name: "x", command: "uvx", args: ["mcp-x"] },
        HOME,
      ),
    ).toBe(false);
    expect(
      matchesMcpEntry(
        ["bash", "-c", "/opt/venv/bin/mcp-x"],
        { name: "x", command: "uvx", args: ["mcp-x"] },
        HOME,
      ),
    ).toBe(false);
    // Not even the entry's own command line inside the `-c` string is one argv element.
    expect(matchesMcpEntry(["bash", "-c", "npx -y @scope/server --flag"], SERVER, HOME)).toBe(
      false,
    );
  });

  it("does not match a different server", () => {
    expect(
      matchesMcpEntry(
        ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/other", "--flag"],
        SERVER,
        HOME,
      ),
    ).toBe(false);
    expect(
      matchesMcpEntry(
        ["/usr/bin/python3", "/opt/venv/bin/mcp-other"],
        { name: "x", command: "uvx", args: ["mcp-x"] },
        HOME,
      ),
    ).toBe(false);
  });

  it("keeps the command guard: a process that only ends with the entry's args is not the server", () => {
    const server: StdioEntryLike = {
      name: "s",
      command: "node",
      args: ["/home/user/app/server.js"],
    };
    expect(matchesMcpEntry(["tail", "-f", "/home/user/app/server.js"], server, HOME)).toBe(false);
    expect(matchesMcpEntry(["node", "/home/user/app/server.js"], server, HOME)).toBe(true);
  });

  it("expands a leading `~/` in the command and the args", () => {
    expect(
      matchesMcpEntry(
        ["node", "/home/user/tools/server.mjs", "--config", "/home/user/etc/conf.toml"],
        { name: "s", command: "node", args: ["~/tools/server.mjs", "--config", "~/etc/conf.toml"] },
        HOME,
      ),
    ).toBe(true);
    expect(
      matchesMcpEntry(
        ["node", "/home/user/tools/server.mjs"],
        { name: "s", command: "node", args: ["~/tools/server.mjs"] },
        HOME,
      ),
    ).toBe(true);
    expect(
      matchesMcpEntry(
        ["node", "/home/other/server.mjs"],
        { name: "s", command: "node", args: ["~/tools/server.mjs"] },
        HOME,
      ),
    ).toBe(false);
  });

  it("on macOS compares the tail as space-joined strings", () => {
    const entry: StdioEntryLike = { name: "s", command: "node", args: ["--config", "my file.txt"] };
    // The split argv cannot align with an arg containing a space; the joined strings can.
    expect(matchesMcpEntry(["node", "--config", "my", "file.txt"], entry, HOME, "darwin")).toBe(
      true,
    );
    expect(matchesMcpEntry(["node", "--config", "my", "file.txt"], entry, HOME, "linux")).toBe(
      false,
    );
  });

  it("does not match an empty argv, or an argv shorter than the entry's args", () => {
    expect(matchesMcpEntry([], SERVER, HOME)).toBe(false);
    expect(matchesMcpEntry(["-y", "@scope/server"], SERVER, HOME)).toBe(false);
  });
});

/** Stub `/proc/<pid>/cmdline` reads for the `linuxDirectChildren` parse test. */
const pidCmdlines: CmdlineReader = (pid) =>
  Promise.resolve(pid === 41 ? ["node", "/…/npx-cli.js"] : ["sleep", "60"]);

/** Stub `ps -A -o pid=,ppid=,args=` output for the `macDirectChildren` parse test. */
const macPsOutput: PsRunner = () =>
  Promise.resolve(
    [
      "    1      0 /sbin/launchd",
      "  4242    100 /usr/bin/python3 /opt/venv/bin/mcp-x --port 9",
      "  4243    100 node /usr/lib/node_modules/npm/bin/npx-cli.js -y @scope/server --flag",
      "   510    4242 grandchild of the checked process",
      "",
    ].join("\n"),
  );

describe("linuxDirectChildren", () => {
  it("pairs the pgrep pids with their /proc cmdlines", async () => {
    const children = await linuxDirectChildren(7, {
      run: () => Promise.resolve({ status: 0, stdout: "  41\n42\n" }),
      readCmdline: pidCmdlines,
    });

    expect(children).toEqual([
      { pid: 41, argv: ["node", "/…/npx-cli.js"] },
      { pid: 42, argv: ["sleep", "60"] },
    ]);
  });

  it("answers no children for pgrep's exit 1 and throws for any other status", async () => {
    expect(
      await linuxDirectChildren(7, {
        run: () => Promise.resolve({ status: 1, stdout: "" }),
        readCmdline: () => Promise.resolve([]),
      }),
    ).toEqual([]);
    await expect(
      linuxDirectChildren(7, {
        run: () => Promise.resolve({ status: 3, stdout: "" }),
        readCmdline: () => Promise.resolve([]),
      }),
    ).rejects.toThrow("pgrep exited with status 3");
    await expect(
      linuxDirectChildren(7, {
        run: () => Promise.resolve({ status: 0, stdout: "not-a-pid" }),
        readCmdline: () => Promise.resolve([]),
      }),
    ).rejects.toThrow("not a number");
    await expect(
      linuxDirectChildren(7, {
        run: () => Promise.resolve({ status: 0, stdout: "41" }),
        readCmdline: () => Promise.reject(new Error("EACCES")),
      }),
    ).rejects.toThrow("EACCES");
  });

  it("reads a real child's argv from /proc", async () => {
    const dir = mkdtempSync(join(tmpdir(), "reaper-argv-"));
    const script = join(dir, "child.mjs");
    writeFileSync(script, "setInterval(() => {}, 1000);\n");
    const parent =
      "const child = require('child_process')" +
      `.spawn(${JSON.stringify(process.execPath)}, [${JSON.stringify(script)}], {stdio:'ignore'});` +
      "process.stdin.on('data', () => { child.once('exit', () => process.exit(0)); child.kill(); });" +
      "setInterval(() => {}, 1000);";
    const parentProcess = execFile(process.execPath, ["-e", parent], { detached: true });
    let childPid: number | undefined;
    try {
      await vi.waitFor(async () => {
        const children = await linuxDirectChildren(parentProcess.pid as number, {
          run: runPgrep,
          readCmdline: readProcCmdline,
        });
        expect(children).toEqual([{ pid: expect.any(Number), argv: [process.execPath, script] }]);
        childPid = children[0]?.pid;
      });
      const exited = once(parentProcess, "exit");
      parentProcess.stdin?.end("stop");
      await exited;
      // Finding 20: stopping the parent must also stop and reap its child.
      expect(await readProcCmdline(childPid as number).catch(() => [])).toEqual([]);
    } finally {
      // Also clean up on a failed assertion: the regression itself must never leak a child.
      if (childPid !== undefined) {
        try {
          process.kill(childPid, "SIGKILL");
        } catch {
          /* already gone */
        }
      }
      try {
        process.kill(-(parentProcess.pid as number), "SIGKILL");
      } catch {
        /* already gone */
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("macDirectChildren", () => {
  it("filters `ps -A -o pid=,ppid=,args=` by ppid and splits the args on spaces", async () => {
    expect(await macDirectChildren(100, macPsOutput)).toEqual([
      { pid: 4242, argv: ["/usr/bin/python3", "/opt/venv/bin/mcp-x", "--port", "9"] },
      {
        pid: 4243,
        argv: ["node", "/usr/lib/node_modules/npm/bin/npx-cli.js", "-y", "@scope/server", "--flag"],
      },
    ]);
  });

  it("throws for a row it cannot parse, and for a ps that cannot run", async () => {
    await expect(
      macDirectChildren(1, () => Promise.resolve("   7   not-a-number args")),
    ).rejects.toThrow("pids are not numbers");
    await expect(
      macDirectChildren(1, () => Promise.reject(new Error("spawn ps ENOENT"))),
    ).rejects.toThrow("ENOENT");
  });
});

describe.skipIf(process.platform === "win32")(
  "createBlockingChildProcessCheck — a real process",
  () => {
    // A stand-in for Pi: starts its stdio MCP server (and optionally an unrelated child) and stops
    // them when a line arrives on stdin.
    const serverScript = join(mkdtempSync(join(tmpdir(), "reaper-server-")), "server.mjs");
    writeFileSync(serverScript, "setInterval(() => {}, 1000);\n");

    function parentScript(withExtraChild: boolean): string {
      const kids = [
        `cp.spawn(${JSON.stringify(process.execPath)}, [${JSON.stringify(serverScript)}], {stdio:'ignore'})`,
        ...(withExtraChild ? ["cp.spawn('sleep', ['61'], {stdio:'ignore'})"] : []),
      ];
      return (
        `const cp = require('child_process');\nconst kids = [${kids.join(",")}];\n` +
        "process.stdin.on('data', () => { for (const kid of kids) kid.kill(); process.exit(0); });\n" +
        "setInterval(() => {}, 1000);"
      );
    }

    const entries = (): StdioEntryLike[] => [{ name: "s", command: "node", args: [serverScript] }];

    let transport: PiRpcTransport | undefined;
    afterEach(async () => {
      await transport?.close();
      transport = undefined;
    });

    it("a child that matches the enabled stdio entry does not block; an extra child does", async () => {
      transport = createProcessTransport({
        args: [process.execPath, "-e", parentScript(false)],
        cwd: ".",
        env: {},
      });
      const check = createBlockingChildProcessCheck({
        enabledStdioEntries: entries,
        warned: { done: false },
      });

      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(false));

      transport.notify("stop");
      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(false));
    });

    it("one extra child keeps the process", async () => {
      transport = createProcessTransport({
        args: [process.execPath, "-e", parentScript(true)],
        cwd: ".",
        env: {},
      });
      const check = createBlockingChildProcessCheck({
        enabledStdioEntries: entries,
        warned: { done: false },
      });

      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(true));

      transport.notify("stop");
      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(false));
    });

    it("without entries the old rule holds: any child keeps the process", async () => {
      transport = createProcessTransport({
        args: [process.execPath, "-e", parentScript(false)],
        cwd: ".",
        env: {},
      });
      const check = createBlockingChildProcessCheck({ warned: { done: false } });

      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(true));

      transport.notify("stop");
      await vi.waitFor(async () => expect(await check(transport?.pid)).toBe(false));
    });
  },
);

describe("hasBlockingChildProcesses on a session", () => {
  it("asks about the process the transport spawned", async () => {
    const asked: number[] = [];
    const client = new PiAgentClient({
      command: ["pi"],
      binaryResolver: () => true,
      pgrep: (pid) => {
        asked.push(pid);
        return Promise.resolve({ status: 0, stdout: "" });
      },
      transportFactory: () => ({
        pid: 4242,
        request: () => Promise.resolve({}),
        notify: () => {},
        onEvent: () => () => {},
        close: () => Promise.resolve(),
      }),
    });
    const session = await client.createSession({ provider: "pi", cwd: "." });

    expect(await session.hasBlockingChildProcesses?.()).toBe(true);
    expect(asked).toEqual([4242]);
  });

  it("is false for a mock session", async () => {
    const session = await new MockAgentClient().createSession({ provider: "mock", cwd: "." });

    expect(await session.hasBlockingChildProcesses?.()).toBe(false);
  });
});

describe.skipIf(process.platform !== "linux")("observed Linux MCP argv regressions", () => {
  it.each([
    ["npx", ["-y"]],
    ["npx", ["--yes"]],
    ["npx", []],
  ] as const)("matches %s %j after npm rewrites its title (finding 4)", async (command, flags) => {
    const dir = mkdtempSync(join(tmpdir(), "reaper-npx-"));
    const script = join(dir, "server.mjs");
    writeFileSync(script, "setInterval(() => {}, 1000);\n");
    // node is already on PATH: npx uses it locally, never downloads a package.
    const args = [...flags, "node", script, "--flag", "two words"];
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, npm_config_offline: "true" },
    });
    try {
      let argv: string[] = [];
      await vi.waitFor(async () => {
        argv = await readProcCmdline(child.pid as number);
        expect(argv[0]).toBe(`npm exec node ${script} --flag two words`);
      });
      expect(matchesMcpEntry(argv, { name: "s", command, args }, dir)).toBe(true);
      expect(
        matchesMcpEntry(
          argv,
          {
            name: "s",
            command,
            args: [...flags, "node", script + "-other", "--flag", "two words"],
          },
          dir,
        ),
      ).toBe(false);
      const check = createBlockingChildProcessCheck({
        run: async () => ({ status: 0, stdout: String(child.pid) }),
        enabledStdioEntries: async () => [{ name: "s", command, args }],
      });
      expect(await check(process.pid)).toBe(false);
    } finally {
      const exited = once(child, "exit");
      try {
        process.kill(-(child.pid as number), "SIGKILL");
      } catch {
        /* already gone */
      }
      await exited;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([false, true])(
    "matches a real shebang script, empty argument=%s (findings 18, 19)",
    async (emptyArg) => {
      const dir = mkdtempSync(join(tmpdir(), "reaper-shebang-"));
      const script = join(dir, "server");
      writeFileSync(script, "#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n", { mode: 0o700 });
      const args = emptyArg ? ["", "--flag", ""] : [];
      const child = spawn(script, args, { stdio: "ignore" });
      try {
        await vi.waitFor(async () => {
          // Reading the actual proc bytes catches both interior and final empty arguments.
          const argv = await readProcCmdline(child.pid as number);
          expect(argv.slice(1)).toEqual([script, ...args]);
          expect(matchesMcpEntry(argv, { name: "s", command: script, args }, dir)).toBe(true);
          expect(
            matchesMcpEntry(argv, { name: "other", command: script + "-other", args }, dir),
          ).toBe(false);
          expect(
            matchesMcpEntry(argv, { name: "s", command: script, args: [...args, "extra"] }, dir),
          ).toBe(false);
        });
      } finally {
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe.skipIf(process.platform !== "linux")(
  "real npm option parsing, redaction and ps titles",
  () => {
    const cases: Array<[string[], string[]]> = [
      [["-y", "--quiet"], []],
      [["-q", "-y"], []],
      [["--silent"], []],
      [["-y", "--prefer-offline"], []],
      [["--prefer-offline", "-y"], []],
      [["--registry=http://127.0.0.1:1", "-y"], []],
      [["--registry", "http://127.0.0.1:1", "-y"], []],
      [["-y", "-p", "review-local"], []],
      [["--package", "review-local"], []],
      [["--package=review-local", "-y"], []],
      [["-p=review-local", "--no-install"], []],
      [["--quiet", "--yes=true", "--cache", "/tmp/reaper-unused-cache"], []],
      [["--loglevel=silent", "--no-progress", "--prefer-online=false"], []],
      [["--yes=false", "--offline", "--"], []],
      [[], ["postgresql://user:pw@localhost/db"]],
      [[], ["https://user:pass@host/mcp"]],
      [[], ["https://user:p%40ss@host/mcp"]],
      [[], ["--url=https://u:pw@localhost/db", "postgresql://u:p%3F@localhost/db"]],
      [[], ["plain", "   ", "", "after-space"]],
      [[], ["12345678-1234-1234-1234-123456789abc"]],
      [[], ["--header", "Authorization: Bearer 12345678-1234-1234-1234-123456789abc"]],
      [[], ["npm_123456789012345678901234567890123456"]],
      [
        ["--quiet", "--prefer-offline", "-y"],
        ["two words", "--quiet", "", "final"],
      ],
    ];
    it.each(cases)(
      "matches options %j and positionals %j on proc and real ps output",
      async (flags, serverArgs) => {
        const dir = mkdtempSync(join(tmpdir(), "reaper-npm-options-"));
        mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
        mkdirSync(join(dir, "node_modules", "review-local"));
        writeFileSync(
          join(dir, "node_modules", "review-local", "package.json"),
          JSON.stringify({
            name: "review-local",
            version: "1.0.0",
            bin: { "review-bin": "bin.js" },
          }),
        );
        const script = join(dir, "node_modules", ".bin", "review-bin");
        writeFileSync(
          script,
          `#!${process.execPath}\nrequire('fs').writeFileSync(${JSON.stringify(join(dir, "ready"))}, 'ready'); setInterval(() => {}, 1000);\n`,
          { mode: 0o700 },
        );
        const args = [...flags, "review-bin", ...serverArgs];
        const child = spawn("npx", args, {
          cwd: dir,
          detached: true,
          stdio: "ignore",
          env: { ...process.env, npm_config_offline: "true" },
        });
        try {
          await vi.waitFor(() => expect(existsSync(join(dir, "ready"))).toBe(true), {
            timeout: 5000,
          });
          const argv = await readProcCmdline(child.pid!);
          // Capture actual ps output; pass it through the daemon's macOS parser, not invented argv.
          const ps = await new Promise<string>((resolve, reject) =>
            execFile("ps", ["-p", String(child.pid), "-o", "pid=,ppid=,args="], (err, stdout) =>
              err ? reject(err) : resolve(stdout),
            ),
          );
          const entry = { name: "local", command: "npx", args };
          expect(matchesMcpEntry(argv, entry, dir, "linux")).toBe(true);
          const check = createBlockingChildProcessCheck({
            platform: "darwin",
            ps: async () => ps,
            enabledStdioEntries: async () => [entry],
          });
          expect(await check(process.pid)).toBe(false);
          const parsed = await macDirectChildren(process.pid, async () => ps);
          expect(parsed).toHaveLength(1);
          expect(
            matchesMcpEntry(parsed[0]!.argv, { ...entry, args: [...args, "other"] }, dir, "darwin"),
          ).toBe(false);
          // Only npm's own normalization is allowed: another command or positional must not match.
          expect(
            matchesMcpEntry(
              argv,
              { ...entry, args: [...flags, "different-bin", ...serverArgs] },
              dir,
            ),
          ).toBe(false);
          expect(matchesMcpEntry(argv, { ...entry, args: [...args, "extra"] }, dir)).toBe(false);
        } finally {
          const exited =
            child.exitCode === null && child.signalCode === null
              ? once(child, "exit")
              : Promise.resolve();
          try {
            process.kill(-child.pid!, "SIGKILL");
          } catch {
            /* already gone */
          }
          await exited;
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );

    it.each(["--eval", "--eval="])(
      "does not mistake a real node %s helper for the no-argument script it mentions",
      async (evalFlag) => {
        const dir = mkdtempSync(join(tmpdir(), "reaper-eval-helper-"));
        const script = join(dir, "server");
        writeFileSync(script, "#!/usr/bin/env node\nsetInterval(() => {}, 1000);\n", {
          mode: 0o700,
        });
        const child = spawn(
          process.execPath,
          evalFlag.endsWith("=")
            ? [evalFlag + "setInterval(() => {}, 1000)", script]
            : [evalFlag, "setInterval(() => {}, 1000)", script],
          { stdio: "ignore" },
        );
        try {
          await vi.waitFor(async () =>
            expect((await readProcCmdline(child.pid!)).at(-1)).toBe(script),
          );
          expect(
            matchesMcpEntry(
              await readProcCmdline(child.pid!),
              { name: "s", command: script, args: [] },
              dir,
            ),
          ).toBe(false);
        } finally {
          const exited = once(child, "exit");
          child.kill("SIGKILL");
          await exited;
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );

    it.each([`#!/usr/bin/env -S node --no-warnings`, `#!${process.execPath} --no-warnings`])(
      "matches a no-argument shebang with interpreter flags: %s",
      async (shebang) => {
        const dir = mkdtempSync(join(tmpdir(), "reaper-shebang-flags-"));
        const script = join(dir, "server");
        writeFileSync(script, shebang + "\nsetInterval(() => {}, 1000);\n", { mode: 0o700 });
        const child = spawn(script, [], { stdio: "ignore" });
        try {
          await vi.waitFor(async () => {
            const argv = await readProcCmdline(child.pid!);
            expect(argv.slice(1)).toEqual(["--no-warnings", script]);
            expect(matchesMcpEntry(argv, { name: "s", command: script, args: [] }, dir)).toBe(true);
            expect(
              matchesMcpEntry(argv, { name: "s", command: script + "other", args: [] }, dir),
            ).toBe(false);
          });
        } finally {
          const exited = once(child, "exit");
          child.kill("SIGKILL");
          await exited;
          rmSync(dir, { recursive: true, force: true });
        }
      },
    );
  },
);

describe("npm title fail-closed cases", () => {
  it.each(["--unknown-option", "--__proto__", "--constructor", "--toString"])(
    "does not guess the arity of %s",
    (option) => {
      expect(npxProcessTitle([option, "server"])).toBeUndefined();
      expect(
        matchesMcpEntry(
          ["npm exec server"],
          { name: "s", command: "npx", args: [option, "server"] },
          "/tmp",
        ),
      ).toBe(false);
    },
  );
  it("does not normalize a plaintext observed title into a redacted match", () => {
    const entry = { name: "s", command: "npx", args: ["-y", "server", "https://u:pw@host/mcp"] };
    expect(matchesMcpEntry(["npm exec server https://u:pw@host/mcp"], entry, "/tmp")).toBe(false);
    expect(matchesMcpEntry(["npm exec other https://u:***@host/mcp"], entry, "/tmp")).toBe(false);
  });
  it("preserves values and options after the positional boundary", () => {
    expect(npxProcessTitle(["-y", "server", "--quiet", "--package=other"])).toBe(
      "npm exec server --quiet --package=other",
    );
    expect(npxProcessTitle(["--", "--quiet", "server"])).toBe("npm exec --quiet server");
  });
});

describe.skipIf(process.platform !== "linux")("shell interpreter flags (C)", () => {
  it.each(["-c", "-ec"])("does not exempt a real bash %s inline-code helper", async (flag) => {
    const dir = mkdtempSync(join(tmpdir(), "reaper-shell-inline-"));
    const script = join(dir, "server");
    const child = spawn("bash", [flag, "while IFS= read -r line; do :; done", script], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    try {
      await vi.waitFor(async () => expect((await readProcCmdline(child.pid!)).at(-1)).toBe(script));
      expect(
        matchesMcpEntry(
          await readProcCmdline(child.pid!),
          { name: "s", command: script, args: [] },
          dir,
        ),
      ).toBe(false);
    } finally {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["#!/bin/sh -e", "#!/bin/sh -eu", "#!/bin/sh -p", "#!/usr/bin/env -S bash -e"])(
    "matches real no-argument %s script",
    async (shebang) => {
      const dir = mkdtempSync(join(tmpdir(), "reaper-shell-flags-"));
      const script = join(dir, "server");
      writeFileSync(script, shebang + "\nwhile IFS= read -r line; do :; done\n", { mode: 0o700 });
      const child = spawn(script, [], { stdio: ["pipe", "ignore", "ignore"] });
      try {
        await vi.waitFor(async () => {
          const argv = await readProcCmdline(child.pid!);
          expect(argv.at(-1)).toBe(script);
          expect(argv[1]).toBe(
            shebang.endsWith("-eu") ? "-eu" : shebang.endsWith("-p") ? "-p" : "-e",
          );
          expect(matchesMcpEntry(argv, { name: "s", command: script, args: [] }, dir)).toBe(true);
          expect(
            matchesMcpEntry(argv, { name: "s", command: script + "-other", args: [] }, dir),
          ).toBe(false);
        });
      } finally {
        const exited = once(child, "exit");
        child.kill("SIGKILL");
        await exited;
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
