import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { McpStatusSnapshot } from "@av-pi-studio/protocol";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import { isAlive, killQuietly, readPid } from "../test-support/process-probe.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import {
  McpStatusRunner,
  MCP_STATUS_ERROR_MAX_CHARS,
  MCP_STATUS_SAFE_ERROR,
  MCP_STATUS_TIMEOUT_MS,
  parsePiMcpListOutput,
} from "./mcp-status.js";

/** Exact stdout of the T4 mixed run (`out/s201-t002/out/mcp-live/raw/mixed.out`, Pi 1.11.0). */
const T4_MIXED_JSON = `{
  "servers": [
    {
      "name": "local",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "connected",
      "tools": [
        "echo",
        "add"
      ]
    },
    {
      "name": "off",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": false,
      "exposure": "codemode",
      "transport": "node /tmp/mcp201/fixtures/stdio-server.mjs 2",
      "state": "disabled",
      "tools": []
    },
    {
      "name": "needs_auth",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18641/mcp",
      "state": "needs-auth",
      "tools": []
    },
    {
      "name": "hang",
      "scope": "global",
      "source": "/tmp/mcp201/agent/mcp.json",
      "enabled": true,
      "exposure": "codemode",
      "transport": "http://127.0.0.1:18642/mcp",
      "state": "failed",
      "tools": [],
      "error": "MCP request timed out after 2000ms"
    }
  ],
  "errors": [
    "/tmp/mcp201/agent/mcp.json: server \\"legacy_sse\\": legacy SSE transport is not supported; use the streamable HTTP URL"
  ]
}
`;

const T4_SERVERS = {
  local: { command: "node" },
  off: { command: "node" },
  needs_auth: { url: "http://127.0.0.1:18641/mcp" },
  hang: { url: "http://127.0.0.1:18642/mcp" },
};

const READY_OUTPUT = JSON.stringify({
  servers: [
    {
      name: "local",
      scope: "global",
      source: "/tmp/agent/mcp.json",
      enabled: true,
      exposure: "codemode",
      transport: "node /tmp/agent/server.mjs --token secret-arg-token",
      state: "connected",
      tools: ["echo", "add"],
    },
    {
      name: "broken",
      scope: "global",
      source: "/tmp/agent/mcp.json",
      enabled: true,
      exposure: "codemode",
      transport: "http://user:pass@127.0.0.1:18642/mcp?token=secret-url-token",
      state: "failed",
      tools: [],
      error: "MCP request timed out after 2000ms (secret-error-token)",
    },
  ],
  errors: [],
});

const TEST_COMMAND = ["pi", "mcp", "list", "--json"];

/**
 * A stand-in for `pi mcp list --json` that a test can hold open and release: it numbers itself from
 * `runs`, reads the report `pi` would read (the file at its start) into `ready-<n>`, then prints that
 * report once `<go><n>` exists. It never runs longer than 20 s, so a failed assertion leaves no
 * polling child behind.
 */
const GOVERNOR = `import { existsSync, readFileSync, writeFileSync } from "node:fs";
const [runs, list, readyPrefix, goPrefix] = process.argv.slice(2);
let index = 0;
try { index = Number(readFileSync(runs, "utf8")); } catch {}
writeFileSync(runs, String(index + 1));
const report = readFileSync(list, "utf8");
writeFileSync(readyPrefix + index, "");
const deadline = Date.now() + 20_000;
const tick = () => {
  if (existsSync(goPrefix + index)) {
    process.stdout.write(report);
    process.exit(0);
  }
  if (Date.now() > deadline) process.exit(1);
  setTimeout(tick, 5);
};
tick();
`;

function listReport(name: string): string {
  return JSON.stringify({ servers: [{ name, state: "connected", tools: [] }], errors: [] });
}

function failedRow(name: string, error: string): Record<string, unknown> {
  return { name, state: "failed", tools: [], error };
}

function serverNames(snapshot: McpStatusSnapshot | undefined): string[] {
  return (snapshot?.servers ?? []).map((server) => server.name);
}

async function waitForFile(path: string): Promise<void> {
  await vi.waitFor(
    () => {
      if (!existsSync(path)) throw new Error(`${path} is not there yet`);
    },
    { timeout: 15_000, interval: 10 },
  );
}

async function runsOf(file: string): Promise<number> {
  try {
    return Number.parseInt(await readFile(file, "utf8"), 10);
  } catch {
    return 0;
  }
}

const dirs: string[] = [];
const leftovers: number[] = [];

afterEach(async () => {
  for (const pid of leftovers.splice(0)) killQuietly(pid);
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function testConfig(): PersistedConfig {
  return persistedConfigSchema.parse({
    daemon: { piHome: "/tmp/pi-home-mcp-status-test" },
    agents: { providers: { pi: { env: { MCP_TEST_FLAG: "from-config" } } } },
  });
}

interface SpawnCall {
  command: string[];
  env: Record<string, string>;
  timeoutMs: number;
  cwd?: string;
}

function fakeSpawn(
  handler: (call: SpawnCall) => Promise<InstallSpawnResult> | InstallSpawnResult,
): { spawn: InstallSpawn; calls: SpawnCall[] } {
  const calls: SpawnCall[] = [];
  const spawn: InstallSpawn = async (args) => {
    calls.push({ ...args });
    return handler(args);
  };
  return { spawn, calls };
}

function runnerWith(
  handler: (call: SpawnCall) => Promise<InstallSpawnResult> | InstallSpawnResult,
  extra: Partial<ConstructorParameters<typeof McpStatusRunner>[0]> = {},
): { runner: McpStatusRunner; calls: SpawnCall[] } {
  const { spawn, calls } = fakeSpawn(handler);
  const runner = new McpStatusRunner({
    config: testConfig(),
    spawn,
    piCommand: () => TEST_COMMAND,
    ...extra,
  });
  return { runner, calls };
}

describe("parsePiMcpListOutput", () => {
  it("maps the real T4 mixed-run JSON captured on Pi 1.11.0", () => {
    const parsed = parsePiMcpListOutput(T4_MIXED_JSON, T4_SERVERS);
    expect(parsed).toBeDefined();
    expect(parsed?.servers).toEqual([
      {
        name: "local",
        state: "connected",
        tools: [
          { name: "echo", exposure: "codemode" },
          { name: "add", exposure: "codemode" },
        ],
      },
      { name: "off", state: "disabled", tools: [] },
      { name: "needs_auth", state: "needs-auth", tools: [] },
      {
        name: "hang",
        state: "failed",
        tools: [],
        error: "MCP request timed out after 2000ms",
      },
    ]);
    expect(parsed?.configErrors).toEqual([
      '/tmp/mcp201/agent/mcp.json: server "legacy_sse": legacy SSE transport is not supported; use the streamable HTTP URL',
    ]);
  });

  it("resolves each tool's exposure from toolExposure, else the server's, and cuts errors to 2 KiB", () => {
    const longError = "e".repeat(MCP_STATUS_ERROR_MAX_CHARS + 500);
    const parsed = parsePiMcpListOutput(
      JSON.stringify({
        servers: [
          {
            name: "exposed",
            state: "connected",
            exposure: "deferred",
            tools: ["alpha", "beta"],
            toolExposure: { alpha: "direct" },
            resources: true,
            authProvider: "github",
            error: longError,
          },
          {
            name: "defaulted",
            state: "connected",
            tools: ["gamma"],
          },
        ],
        errors: [],
      }),
      { exposed: { command: "node" }, defaulted: { command: "node" } },
    );
    expect(parsed?.servers[0]).toEqual({
      name: "exposed",
      state: "connected",
      tools: [
        { name: "alpha", exposure: "direct" },
        { name: "beta", exposure: "deferred" },
      ],
      resources: true,
      authProvider: "github",
      error: "e".repeat(MCP_STATUS_ERROR_MAX_CHARS),
    });
    expect(parsed?.servers[1]).toEqual({
      name: "defaulted",
      state: "connected",
      tools: [{ name: "gamma", exposure: "codemode" }],
    });
  });

  it("strips the source snippet Pi forwards from a JSON parse failure in configErrors", () => {
    const secret = "ghp_secretTokenValue0123";
    const parsed = parsePiMcpListOutput(
      JSON.stringify({
        servers: [],
        errors: [
          `/tmp/agent/mcp.json: Unexpected token 'g', ..."GITHUB_TOKEN": ${secret}}"... is not valid JSON`,
          `/tmp/agent/mcp.json: Unexpected token 'g', "GITHUB_TOKEN": ${secret}" is not valid JSON`,
          '/tmp/agent/mcp.json: server "legacy" conflicts with "Legacy"',
        ],
      }),
    );
    expect(parsed?.configErrors).toEqual([
      "/tmp/agent/mcp.json: invalid JSON",
      "/tmp/agent/mcp.json: invalid JSON",
      '/tmp/agent/mcp.json: server "legacy" conflicts with "Legacy"',
    ]);
    expect(JSON.stringify(parsed)).not.toContain(secret);
  });

  it("reduces Bun's parse message to invalid JSON and keeps Pi's own rule messages (allowlist)", () => {
    const secret = "ghp_secretTokenValue0123";
    const parsed = parsePiMcpListOutput(
      JSON.stringify({
        servers: [],
        errors: [
          `/tmp/agent/mcp.json: JSON Parse error: Unexpected identifier "${secret}"`,
          `/tmp/agent/mcp.json: JSON Parse error: Unexpected identifier "${secret}" at position 42`,
          '/tmp/agent/mcp.json: expected an object with an "mcpServers" object',
          "/tmp/agent/mcp.json: autoEnableCodemode must be a boolean",
          '/tmp/agent/mcp.json: server "legacy": legacy SSE transport is not supported',
          '/tmp/agent/mcp.json: server "legacy" conflicts with "Legacy"',
          '/tmp/agent/mcp.json: invalid server name "my server" (use letters, digits, "_" and "-")',
          '/tmp/agent/mcp.json: invalid server name "git.hub" (use letters, digits, "_" and "-")',
        ],
      }),
    );
    expect(parsed?.configErrors).toEqual([
      "/tmp/agent/mcp.json: invalid JSON",
      "/tmp/agent/mcp.json: invalid JSON at position 42",
      '/tmp/agent/mcp.json: expected an object with an "mcpServers" object',
      "/tmp/agent/mcp.json: autoEnableCodemode must be a boolean",
      '/tmp/agent/mcp.json: server "legacy": legacy SSE transport is not supported',
      '/tmp/agent/mcp.json: server "legacy" conflicts with "Legacy"',
      '/tmp/agent/mcp.json: invalid server name "my server" (use letters, digits, "_" and "-")',
      '/tmp/agent/mcp.json: invalid server name "git.hub" (use letters, digits, "_" and "-")',
    ]);
    expect(JSON.stringify(parsed)).not.toContain(secret);
  });

  it("resolves overrides with Object.hasOwn so tools named like Object.prototype members keep an exposure", () => {
    const parsed = parsePiMcpListOutput(
      JSON.stringify({
        servers: [
          {
            name: "proto",
            state: "connected",
            exposure: "deferred",
            tools: ["constructor", "toString", "hasOwnProperty", "echo"],
            toolExposure: { toString: "direct" },
          },
        ],
        errors: [],
      }),
    );
    expect(parsed?.servers[0]?.tools).toEqual([
      { name: "constructor", exposure: "deferred" },
      { name: "toString", exposure: "direct" },
      { name: "hasOwnProperty", exposure: "deferred" },
      { name: "echo", exposure: "deferred" },
    ]);
    const roundTripped = JSON.parse(JSON.stringify(parsed?.servers[0])) as {
      tools: Array<{ name: string; exposure?: unknown }>;
    };
    for (const tool of roundTripped.tools) expect(typeof tool.exposure).toBe("string");
  });

  it("accepts an empty report and rejects garbage or a drifted shape", () => {
    expect(parsePiMcpListOutput(JSON.stringify({ servers: [], errors: [] }))).toEqual({
      servers: [],
      configErrors: [],
    });
    expect(parsePiMcpListOutput("not json")).toBeUndefined();
    expect(parsePiMcpListOutput("{}")).toBeUndefined();
    expect(
      parsePiMcpListOutput(JSON.stringify({ servers: [{ name: "x" }], errors: [] })),
    ).toBeUndefined();
    expect(parsePiMcpListOutput(JSON.stringify({ servers: [], errors: [1] }))).toBeUndefined();
  });
});

describe("McpStatusRunner", () => {
  it("shares one in-flight run between concurrent refresh calls", async () => {
    const gate = Promise.withResolvers<InstallSpawnResult>();
    const { runner, calls } = runnerWith(() => gate.promise);

    const first = runner.status({ refresh: true });
    const second = runner.status({ refresh: true });
    const third = runner.status({ refresh: true });
    await vi.waitFor(() => expect(calls).toHaveLength(1));

    gate.resolve({ exitCode: 0, stderr: "", stdout: READY_OUTPUT });
    const snapshots = await Promise.all([first, second, third]);
    expect(snapshots[0]).toEqual(snapshots[1]);
    expect(snapshots[0]).toEqual(snapshots[2]);
    expect(snapshots[0]?.state).toBe("ready");
    expect(calls).toHaveLength(1);
  });

  it("reuses a cached snapshot for 60 s, runs again at the boundary, on refresh and after invalidate()", async () => {
    let now = 1_000_000;
    const { runner, calls } = runnerWith(
      () => ({ exitCode: 0, stderr: "", stdout: READY_OUTPUT }),
      {
        now: () => now,
      },
    );

    const first = await runner.status();
    expect(calls).toHaveLength(1);

    now += 59_999;
    const cached = await runner.status();
    expect(cached).toBe(first);
    expect(calls).toHaveLength(1);

    now += 1;
    const afterTtl = await runner.status();
    expect(calls).toHaveLength(2);
    expect(afterTtl).not.toBe(first);

    now += 1;
    await runner.status({ refresh: true });
    expect(calls).toHaveLength(3);

    runner.invalidate();
    now += 1;
    await runner.status();
    expect(calls).toHaveLength(4);
  });

  it("keeps a config parse error's quoted source out of the snapshot, the push and the log", async () => {
    const secret = "ghp_secretTokenValue0123";
    const { logger, lines } = recordingLogger();
    const { runner } = runnerWith(
      () => ({
        exitCode: 1,
        stderr: "",
        stdout: JSON.stringify({
          servers: [{ name: "local", state: "failed", tools: [], error: "connect failed" }],
          errors: [
            `/tmp/agent/mcp.json: Unexpected token 'g', ..."GITHUB_TOKEN": ${secret}}"... is not valid JSON`,
            `/tmp/agent/mcp.json: JSON Parse error: Unexpected identifier "${secret}"`,
          ],
        }),
      }),
      { logger },
    );
    const pushed: McpStatusSnapshot[] = [];
    runner.onSnapshot((snapshot) => pushed.push(snapshot));

    const snapshot = await runner.status({ refresh: true });

    expect(snapshot.configErrors).toEqual([
      "/tmp/agent/mcp.json: invalid JSON",
      "/tmp/agent/mcp.json: invalid JSON",
    ]);
    expect(JSON.stringify({ snapshot, pushed, lines })).not.toContain(secret);
  });

  it("maps exit code 1 with valid JSON to ready, keeping the failed rows and config errors", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-t4-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    const agentDir = effectivePiHomeKey(config);
    await mkdir(agentDir, { recursive: true });
    await writeFile(join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: T4_SERVERS }), "utf8");
    const { spawn } = fakeSpawn(() => ({ exitCode: 1, stderr: "", stdout: T4_MIXED_JSON }));
    const runner = new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });
    const snapshot = await runner.status({ refresh: true });
    expect(snapshot.state).toBe("ready");
    expect(snapshot.servers.map((server) => server.name)).toEqual([
      "local",
      "off",
      "needs_auth",
      "hang",
    ]);
    expect(snapshot.servers.find((server) => server.name === "hang")).toMatchObject({
      state: "failed",
      error: "MCP request timed out after 2000ms",
    });
    expect(snapshot.configErrors).toHaveLength(1);
    expect(snapshot.checkedAt).toBeTypeOf("number");
    expect(snapshot.durationMs).toBeTypeOf("number");
  });

  it("reports garbage stdout as unavailable/unparsable", async () => {
    const seen: McpStatusSnapshot[] = [];
    const { runner } = runnerWith(() => ({ exitCode: 0, stderr: "", stdout: "{ nope" }));
    runner.onSnapshot((snapshot) => seen.push(snapshot));
    const snapshot = await runner.status();
    expect(snapshot).toMatchObject({
      state: "unavailable",
      reason: "unparsable",
      servers: [],
      configErrors: [],
    });
    expect(seen).toEqual([snapshot]);
  });

  it("kills a never-ending run at the injected timeout cap and reports unavailable/timeout", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-timeout-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    await mkdir(effectivePiHomeKey(config), { recursive: true });
    const pidFile = join(home, "pid");
    const script = `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000);`;
    const started = Date.now();
    const runner = new McpStatusRunner({
      config,
      timeoutMs: 150,
      piCommand: () => [process.execPath, "-e", script],
    });
    const running = runner.status({ refresh: true });
    const pid = await readPid(pidFile);
    leftovers.push(pid);
    expect(isAlive(pid)).toBe(true);

    const snapshot = await running;
    expect(snapshot).toMatchObject({
      state: "unavailable",
      reason: "timeout",
      servers: [],
      configErrors: [],
    });
    await vi.waitFor(() => expect(isAlive(pid)).toBe(false), { timeout: 5_000, interval: 20 });
    expect(Date.now() - started).toBeLessThan(2_000);
    await runner.close();
  });

  it("reports unavailable/spawn_failed without spawning when pi cannot be resolved or the spawn throws", async () => {
    const { spawn, calls } = fakeSpawn(() => ({ exitCode: 0, stderr: "", stdout: READY_OUTPUT }));
    const unresolved = new McpStatusRunner({
      config: testConfig(),
      spawn,
      piCommand: () => null,
    });
    await expect(unresolved.status()).resolves.toMatchObject({
      state: "unavailable",
      reason: "spawn_failed",
      servers: [],
      configErrors: [],
    });
    expect(calls).toHaveLength(0);

    const throwing = new McpStatusRunner({
      config: testConfig(),
      spawn: () => Promise.reject(new Error("ENOENT")),
      piCommand: () => TEST_COMMAND,
    });
    await expect(throwing.status()).resolves.toMatchObject({
      state: "unavailable",
      reason: "spawn_failed",
    });
  });

  it("spawns pi mcp list --json with the agents' env and cwd = agentDir", async () => {
    const config = testConfig();
    const { spawn, calls } = fakeSpawn(() => ({
      exitCode: 0,
      stderr: "",
      stdout: READY_OUTPUT,
    }));
    const runner = new McpStatusRunner({
      config,
      spawn,
      piCommand: () => TEST_COMMAND,
    });
    await runner.status({ refresh: true });

    const call = calls[0];
    const agentDir = effectivePiHomeKey(config);
    expect(agentDir).toBe(resolve("/tmp/pi-home-mcp-status-test", "agent"));
    expect(call?.command).toEqual(["pi", "mcp", "list", "--json"]);
    expect(call?.cwd).toBe(agentDir);
    expect(call?.env.PI_CODING_AGENT_DIR).toBe(agentDir);
    expect(call?.env.PI_CODING_AGENT_SESSION_DIR).toBe(join(agentDir, "sessions"));
    expect(call?.env.MCP_TEST_FLAG).toBe("from-config");
    expect(call?.timeoutMs).toBe(MCP_STATUS_TIMEOUT_MS);
  });

  it("creates a missing agent directory before spawning pi mcp list with it as cwd", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-fresh-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "missing", "pi-home") },
    });
    const agentDir = effectivePiHomeKey(config);
    expect(existsSync(agentDir)).toBe(false);
    let cwdExisted = false;
    const { spawn, calls } = fakeSpawn((call) => {
      cwdExisted = call.cwd !== undefined && existsSync(call.cwd);
      return { exitCode: 0, stderr: "", stdout: READY_OUTPUT };
    });
    const runner = new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });

    const snapshot = await runner.status({ refresh: true });
    expect(cwdExisted).toBe(true);
    expect(calls[0]?.cwd).toBe(agentDir);
    expect(existsSync(agentDir)).toBe(true);
    expect(snapshot.state).toBe("ready");
  });

  it("spawns with an inherited PI_CODING_AGENT_DIR as cwd when neither piHome nor an override is set", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-env-"));
    dirs.push(home);
    const inherited = join(home, "inherited-agent");
    const previous = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = inherited;
    try {
      const config = persistedConfigSchema.parse({});
      const { spawn, calls } = fakeSpawn(() => ({
        exitCode: 0,
        stderr: "",
        stdout: READY_OUTPUT,
      }));
      const runner = new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });

      await runner.status({ refresh: true });
      expect(calls[0]?.cwd).toBe(inherited);
      expect(calls[0]?.env.PI_CODING_AGENT_DIR).toBe(inherited);
    } finally {
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
    }
  });

  it("logs one line per run with outcome/duration/servers and no args, URLs or error text", async () => {
    const { logger, lines } = recordingLogger();
    const { runner } = runnerWith(() => ({ exitCode: 0, stderr: "", stdout: READY_OUTPUT }), {
      logger,
    });
    const snapshot = await runner.status({ refresh: true });
    expect(snapshot.state).toBe("ready");

    expect(lines).toHaveLength(1);
    expect(lines[0]?.msg).toBe("mcp status run");
    expect(lines[0]?.obj).toEqual({
      outcome: "ready",
      durationMs: expect.any(Number),
      servers: 2,
    });
    const logged = JSON.stringify(lines[0]);
    expect(logged).not.toContain("secret");
    expect(logged).not.toContain("node /tmp");
    expect(logged).not.toContain("http://");
    expect(logged).not.toContain("timed out");
  });

  it("drops a run whose file changed under it, kills it, reruns at once, and never caches or pushes the stale snapshot", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-generation-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    await mkdir(effectivePiHomeKey(config), { recursive: true });
    const governor = join(home, "governor.mjs");
    const runs = join(home, "runs");
    const list = join(home, "list.json");
    const ready = join(home, "ready-");
    const go = join(home, "go-");
    await writeFile(governor, GOVERNOR, "utf8");
    await writeFile(list, listReport("first"), "utf8");

    const runner = new McpStatusRunner({
      config,
      piCommand: () => [process.execPath, governor, runs, list, ready, go],
    });
    const pushed: McpStatusSnapshot[] = [];
    runner.onSnapshot((snapshot) => pushed.push(snapshot));

    const first = runner.status();
    await waitForFile(`${ready}0`);
    expect(await runsOf(runs)).toBe(1);

    // A write lands while the run is in flight: the stale child is killed and the repeat starts at
    // once (without waiting for the stale governor's `go` file).
    await writeFile(list, listReport("second"), "utf8");
    runner.invalidate();
    const joined = runner.status({ refresh: true });
    await waitForFile(`${ready}1`);
    expect(await runsOf(runs)).toBe(2); // exactly one follow-up run
    expect(existsSync(`${go}0`)).toBe(false);
    await writeFile(`${go}1`, "");

    const [firstSnapshot, joinedSnapshot] = await Promise.all([first, joined]);
    expect(firstSnapshot).toBe(joinedSnapshot);
    expect(serverNames(firstSnapshot)).toEqual(["second"]);

    // The stale snapshot (server "first") was neither pushed nor cached: one push, the fresh one.
    expect(pushed).toEqual([firstSnapshot]);
    expect(JSON.stringify(pushed)).not.toContain("first");
    const cached = await runner.status();
    expect(cached).toBe(firstSnapshot);
    expect(await runsOf(runs)).toBe(2);

    await runner.close();
  }, 20000);

  it("invalidate() kills the running child and starts the repeat at once", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-invalidate-kill-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    await mkdir(effectivePiHomeKey(config), { recursive: true });
    const server = join(home, "server.mjs");
    const counter = join(home, "counter");
    const pidPrefix = join(home, "pid-");
    await writeFile(
      server,
      `import { readFileSync, writeFileSync } from "node:fs";
const [counter, pidPrefix] = process.argv.slice(2);
let n = 0;
try { n = Number(readFileSync(counter, "utf8")) || 0; } catch {}
writeFileSync(counter, String(n + 1));
writeFileSync(pidPrefix + n, String(process.pid));
if (n === 0) {
  setInterval(() => {}, 1000);
} else {
  process.stdout.write(${JSON.stringify(listReport("second"))});
  process.exit(0);
}
`,
      "utf8",
    );
    const runner = new McpStatusRunner({
      config,
      piCommand: () => [process.execPath, server, counter, pidPrefix],
    });

    const first = runner.status({ refresh: true });
    const firstPid = await readPid(`${pidPrefix}0`);
    leftovers.push(firstPid);
    expect(isAlive(firstPid)).toBe(true);

    runner.invalidate();
    const joined = runner.status({ refresh: true });
    const snapshot = await joined;
    expect(snapshot.state).toBe("ready");
    expect(serverNames(snapshot)).toEqual(["second"]);
    await expect(first).resolves.toBe(snapshot);
    await vi.waitFor(() => expect(isAlive(firstPid)).toBe(false), {
      timeout: 5_000,
      interval: 20,
    });
    await runner.close();
  }, 15000);

  it("gives the whole flight one overall deadline across invalidations even if a spawn never settles", async () => {
    const hanging = Promise.withResolvers<InstallSpawnResult>();
    let calls = 0;
    const { runner } = runnerWith(
      () => {
        calls++;
        return hanging.promise;
      },
      { timeoutMs: 120 },
    );
    const started = Date.now();
    const running = runner.status({ refresh: true });
    await vi.waitFor(() => expect(calls).toBe(1));
    runner.invalidate();
    const snapshot = await running;
    expect(snapshot).toMatchObject({
      state: "unavailable",
      reason: "timeout",
      servers: [],
      configErrors: [],
    });
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("sends the fixed error for entries with env/headers/oauth/auth and Pi's text otherwise", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-safe-error-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    const agentDir = effectivePiHomeKey(config);
    await mkdir(agentDir, { recursive: true });
    await writeFile(
      join(agentDir, "mcp.json"),
      JSON.stringify({
        mcpServers: {
          plain: { command: "node" },
          envlit: { command: "node", env: { TOKEN: "secret-env" } },
          envref: { command: "node", env: { TOKEN: "${TOKEN}" } },
          emptyenv: { command: "node", env: {} },
          headers: {
            url: "https://example.com/mcp",
            headers: { "X-Key": "secret-header" },
          },
          headerscr: {
            url: "https://example.com/mcp",
            headers: { "X-Key": "secret\n" },
          },
          oauth: {
            url: "https://example.com/mcp",
            oauth: { clientId: "id", clientSecret: "secret-oauth" },
          },
          auth: {
            url: "https://example.com/mcp",
            auth: { provider: "github" },
          },
          both: { url: "https://example.com/mcp", command: "node", env: { A: "secret" } },
        },
      }),
      "utf8",
    );
    const longError = `plain error ${"e".repeat(MCP_STATUS_ERROR_MAX_CHARS)}`;
    const { spawn } = fakeSpawn(() => ({
      exitCode: 1,
      stderr: "",
      stdout: JSON.stringify({
        servers: [
          failedRow("plain", longError),
          failedRow("envlit", "secret-env"),
          failedRow("envref", "resolved token value"),
          failedRow("emptyenv", "empty env error"),
          failedRow("headers", "secret-header"),
          failedRow("headerscr", "secret\n"),
          failedRow("oauth", "secret-oauth"),
          failedRow("auth", "secret-auth"),
          failedRow("both", "secret"),
        ],
        errors: [],
      }),
    }));
    const runner = new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });

    const snapshot = await runner.status({ refresh: true });
    const errorOf = (name: string) =>
      snapshot.servers.find((server) => server.name === name)?.error ?? "";
    expect(errorOf("plain")).toBe(longError.slice(0, MCP_STATUS_ERROR_MAX_CHARS));
    for (const name of [
      "envlit",
      "envref",
      "emptyenv",
      "headers",
      "headerscr",
      "oauth",
      "auth",
      "both",
    ]) {
      expect(errorOf(name)).toBe(MCP_STATUS_SAFE_ERROR);
    }
    const surface = JSON.stringify(snapshot);
    for (const text of [
      "secret-env",
      "resolved token value",
      "empty env error",
      "secret-header",
      "secret-oauth",
      "secret-auth",
      "secret\n",
    ]) {
      expect(surface).not.toContain(text);
    }
  });

  it("sends the fixed error when the entry cannot be determined: missing name, unreadable config, changed file", async () => {
    // Missing name (and known plain entry beside it).
    const home = await mkdtemp(join(tmpdir(), "mcp-status-unknown-entry-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    const agentDir = effectivePiHomeKey(config);
    await mkdir(agentDir, { recursive: true });
    const configPath = join(agentDir, "mcp.json");
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { known: { command: "node" } } }),
      "utf8",
    );
    const rows = JSON.stringify({
      servers: [
        { name: "known", state: "failed", tools: [], error: "plain failure" },
        { name: "unknown", state: "failed", tools: [], error: "raw failure" },
      ],
      errors: [],
    });
    const missing = new McpStatusRunner({
      config,
      spawn: fakeSpawn(() => ({ exitCode: 1, stderr: "", stdout: rows })).spawn,
      piCommand: () => TEST_COMMAND,
    });
    const missingSnapshot = await missing.status({ refresh: true });
    expect(missingSnapshot.servers.find((server) => server.name === "known")?.error).toBe(
      "plain failure",
    );
    expect(missingSnapshot.servers.find((server) => server.name === "unknown")?.error).toBe(
      MCP_STATUS_SAFE_ERROR,
    );

    // Unreadable config.
    await writeFile(configPath, "{ broken", "utf8");
    const unreadable = new McpStatusRunner({
      config,
      spawn: fakeSpawn(() => ({ exitCode: 1, stderr: "", stdout: rows })).spawn,
      piCommand: () => TEST_COMMAND,
    });
    const unreadableSnapshot = await unreadable.status({ refresh: true });
    expect(unreadableSnapshot.servers.map((server) => server.error)).toEqual([
      MCP_STATUS_SAFE_ERROR,
      MCP_STATUS_SAFE_ERROR,
    ]);

    // File changed while the run was in flight.
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { known: { command: "node" } } }),
      "utf8",
    );
    const changed = new McpStatusRunner({
      config,
      spawn: fakeSpawn(async () => {
        await writeFile(
          configPath,
          JSON.stringify({
            mcpServers: { known: { command: "node", description: "edited during the run" } },
          }),
          "utf8",
        );
        return { exitCode: 1, stderr: "", stdout: rows };
      }).spawn,
      piCommand: () => TEST_COMMAND,
    });
    const changedSnapshot = await changed.status({ refresh: true });
    expect(changedSnapshot.servers.map((server) => server.error)).toEqual([
      MCP_STATUS_SAFE_ERROR,
      MCP_STATUS_SAFE_ERROR,
    ]);
  });

  it("sends the fixed error for every server when mcp-auth.json is invalid or unreadable after the run", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-auth-file-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    const agentDir = effectivePiHomeKey(config);
    await mkdir(agentDir, { recursive: true });
    await writeFile(
      join(agentDir, "mcp.json"),
      JSON.stringify({
        mcpServers: { first: { command: "node" }, second: { command: "node" } },
      }),
      "utf8",
    );
    const authPath = join(agentDir, "mcp-auth.json");
    const rows = JSON.stringify({
      servers: [failedRow("first", "first raw failure"), failedRow("second", "second raw failure")],
      errors: [],
    });
    const runner = (spawn = fakeSpawn(() => ({ exitCode: 1, stderr: "", stdout: rows })).spawn) =>
      new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });
    const errorsOf = async (spawn?: InstallSpawn) =>
      (await runner(spawn).status({ refresh: true })).servers.map((server) => server.error);

    // Missing auth file: Pi errors pass through.
    expect(await errorsOf()).toEqual(["first raw failure", "second raw failure"]);

    // Valid auth file: Pi errors pass through.
    await writeFile(authPath, "{}", "utf8");
    expect(await errorsOf()).toEqual(["first raw failure", "second raw failure"]);

    // Invalid JSON before the run: every row gets the fixed message, with no file content.
    const authSecret = "ghp_AUTHSECRETTOKEN0123456789";
    await writeFile(authPath, `{"k": ${authSecret}}`, "utf8");
    const invalidSnapshot = await runner().status({ refresh: true });
    expect(invalidSnapshot.servers.map((server) => server.error)).toEqual([
      MCP_STATUS_SAFE_ERROR,
      MCP_STATUS_SAFE_ERROR,
    ]);
    expect(JSON.stringify(invalidSnapshot)).not.toContain(authSecret);
    expect(JSON.stringify(invalidSnapshot)).not.toContain("mcp-auth.json");

    // Checked as it is after the run: a file repaired during the run no longer blocks Pi's text.
    const repairedSnapshot = await runner(
      fakeSpawn(async () => {
        await writeFile(authPath, "{}", "utf8");
        return { exitCode: 1, stderr: "", stdout: rows };
      }).spawn,
    ).status({ refresh: true });
    expect(repairedSnapshot.servers.map((server) => server.error)).toEqual([
      "first raw failure",
      "second raw failure",
    ]);

    // Cannot be read for another reason than not existing (a directory).
    await rm(authPath, { force: true });
    await mkdir(authPath);
    expect(await errorsOf()).toEqual([MCP_STATUS_SAFE_ERROR, MCP_STATUS_SAFE_ERROR]);

    // Damage caused during the run counts: the file is missing before, invalid after.
    await rm(authPath, { recursive: true, force: true });
    const duringSecret = "ghp_DURINGRUNSECRET0123456789";
    const duringSnapshot = await runner(
      fakeSpawn(async () => {
        await writeFile(authPath, `{"k": ${duringSecret}}`, "utf8");
        return { exitCode: 1, stderr: "", stdout: rows };
      }).spawn,
    ).status({ refresh: true });
    expect(duringSnapshot.servers.map((server) => server.error)).toEqual([
      MCP_STATUS_SAFE_ERROR,
      MCP_STATUS_SAFE_ERROR,
    ]);
    expect(JSON.stringify(duringSnapshot)).not.toContain(duringSecret);
  });

  it("sets PI_CODING_AGENT_DIR to the resolved agent dir last, overriding a relative provider override", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-relative-env-"));
    dirs.push(home);
    const agentDir = join(home, "agent");
    await mkdir(agentDir, { recursive: true });
    const relativeOverride = relative(process.cwd(), agentDir);
    const config = persistedConfigSchema.parse({
      agents: { providers: { pi: { env: { PI_CODING_AGENT_DIR: relativeOverride } } } },
    });
    const { spawn, calls } = fakeSpawn(() => ({
      exitCode: 0,
      stderr: "",
      stdout: READY_OUTPUT,
    }));
    const runner = new McpStatusRunner({ config, spawn, piCommand: () => TEST_COMMAND });

    await runner.status({ refresh: true });
    expect(calls[0]?.cwd).toBe(agentDir);
    expect(calls[0]?.env.PI_CODING_AGENT_DIR).toBe(agentDir);
  });

  it("close() ends an in-flight pi mcp list child (real child through the default InstallProcesses seam)", async () => {
    const home = await mkdtemp(join(tmpdir(), "mcp-status-close-"));
    dirs.push(home);
    const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
    const agentDir = effectivePiHomeKey(config);
    await mkdir(agentDir, { recursive: true });
    const pidFile = join(home, "pid");
    const runner = new McpStatusRunner({
      config,
      piCommand: () => ["sh", "-c", 'echo $$ > "$1"; exec sleep 60', "sh", pidFile],
    });

    const running = runner.status({ refresh: true });
    const pid = await readPid(pidFile);
    leftovers.push(pid);
    expect(isAlive(pid)).toBe(true);

    await runner.close();

    expect(isAlive(pid)).toBe(false);
    await expect(running).resolves.toMatchObject({ state: "unavailable" });
    // Refuses to start another child afterwards.
    await expect(runner.status({ refresh: true })).resolves.toMatchObject({
      state: "unavailable",
      reason: "spawn_failed",
    });
  }, 15000);

  it("notifies subscribers once per finished run (never at its start) and stops after unsubscribe", async () => {
    const seen: McpStatusSnapshot[] = [];
    const gate = Promise.withResolvers<InstallSpawnResult>();
    const { runner } = runnerWith(() => gate.promise);
    const unsubscribe = runner.onSnapshot((snapshot) => seen.push(snapshot));
    const running = runner.status({ refresh: true });
    // Nothing is pushed while the run is in flight: the push carries a whole snapshot.
    await new Promise<void>((done) => setTimeout(done, 20));
    expect(seen).toEqual([]);
    gate.resolve({ exitCode: 0, stderr: "", stdout: READY_OUTPUT });
    const snapshot = await running;
    expect(seen).toEqual([snapshot]);
    expect(seen[0]?.state).toBe("ready");

    unsubscribe();
    await runner.status({ refresh: true });
    expect(seen).toHaveLength(1);
  });
});
