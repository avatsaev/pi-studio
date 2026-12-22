import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import type { McpStatusSnapshot } from "@av-pi-studio/protocol";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import {
  McpStatusRunner,
  MCP_STATUS_ERROR_MAX_CHARS,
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
    const parsed = parsePiMcpListOutput(T4_MIXED_JSON);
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
    expect(calls).toHaveLength(1);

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

  it("maps exit code 1 with valid JSON to ready, keeping the failed rows and config errors", async () => {
    const { runner } = runnerWith(() => ({
      exitCode: 1,
      stderr: "",
      stdout: T4_MIXED_JSON,
    }));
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
    expect(seen.map((item) => item.state)).toEqual(["running", "unavailable"]);
    expect(seen[1]).toEqual(snapshot);
  });

  it("kills a never-ending run at the injected timeout cap and reports unavailable/timeout", async () => {
    const started = Date.now();
    const { runner, calls } = runnerWith(
      ({ timeoutMs }) =>
        new Promise<InstallSpawnResult>((resolveResult) => {
          setTimeout(
            () => resolveResult({ exitCode: null, stderr: "", timedOut: true }),
            timeoutMs,
          );
        }),
      { timeoutMs: 10 },
    );
    const snapshot = await runner.status({ refresh: true });
    expect(calls[0]?.timeoutMs).toBe(10);
    expect(snapshot).toMatchObject({
      state: "unavailable",
      reason: "timeout",
      servers: [],
      configErrors: [],
    });
    expect(Date.now() - started).toBeLessThan(2_000);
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

  it("notifies subscribers on start and finish, and stops after unsubscribe", async () => {
    const seen: McpStatusSnapshot[] = [];
    const { runner } = runnerWith(() => ({ exitCode: 0, stderr: "", stdout: READY_OUTPUT }));
    const unsubscribe = runner.onSnapshot((snapshot) => seen.push(snapshot));
    await runner.status({ refresh: true });
    expect(seen.map((item) => item.state)).toEqual(["running", "ready"]);

    unsubscribe();
    await runner.status({ refresh: true });
    expect(seen).toHaveLength(2);
  });
});
