import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import type { McpStatusSnapshot } from "@av-pi-studio/protocol";
import { afterEach, describe, expect, it } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import { isAlive, killQuietly, readPid } from "../test-support/process-probe.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import { createLimiter } from "../util/concurrency.js";
import { entryHash } from "./mcp-operations.js";
import {
  isOAuthCapableEntry,
  McpServersService,
  MCP_LOGOUT_TIMEOUT_MS,
  type McpStatusSource,
} from "./mcp-service.js";
import { McpStatusRunner } from "./mcp-status.js";

const READY_STATUS: McpStatusSnapshot = {
  state: "ready",
  checkedAt: 1,
  durationMs: 1,
  servers: [],
  configErrors: [],
};

const tempDirs: string[] = [];
const leftovers: number[] = [];

afterEach(async () => {
  for (const pid of leftovers.splice(0)) killQuietly(pid);
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

interface Fixture {
  home: string;
  agentDir: string;
  configPath: string;
  config: PersistedConfig;
}

async function makeFixture(): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "pi-studio-mcp-service-"));
  tempDirs.push(home);
  const config = persistedConfigSchema.parse({
    daemon: { piHome: join(home, "pi-home") },
    agents: { providers: { pi: { env: { MCP_TEST_FLAG: "from-config" } } } },
  });
  const agentDir = effectivePiHomeKey(config);
  await mkdir(agentDir, { recursive: true });
  return { home, agentDir, configPath: join(agentDir, "mcp.json"), config };
}

async function writeConfig(configPath: string, doc: unknown): Promise<void> {
  await writeFile(configPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
}

async function readConfig(configPath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(configPath, "utf8")) as Record<string, unknown>;
}

function fakeStatusSource(snapshot: McpStatusSnapshot = READY_STATUS) {
  const events: string[] = [];
  const statusCalls: Array<{ refresh?: boolean } | undefined> = [];
  const listeners = new Set<(snapshot: McpStatusSnapshot) => void>();
  let invalidations = 0;
  let current = snapshot;
  const source: McpStatusSource = {
    status: async (options) => {
      events.push("status");
      statusCalls.push(options);
      return current;
    },
    invalidate: () => {
      events.push("invalidate");
      invalidations++;
    },
    onSnapshot: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    source,
    events,
    statusCalls,
    invalidations: () => invalidations,
    emit: (next: McpStatusSnapshot) => {
      for (const listener of listeners) listener(next);
    },
    setSnapshot: (next: McpStatusSnapshot) => {
      current = next;
    },
  };
}

interface SpawnCall {
  command: string[];
  env: Record<string, string>;
  timeoutMs: number;
  cwd?: string;
}

function fakeSpawn(
  initial: InstallSpawnResult | ((args: SpawnCall) => Promise<InstallSpawnResult>) = {
    exitCode: 0,
    stderr: "",
  },
) {
  const calls: SpawnCall[] = [];
  let result: (args: SpawnCall) => Promise<InstallSpawnResult> =
    typeof initial === "function" ? initial : async () => initial;
  const spawn: InstallSpawn = async (args) => {
    calls.push({ ...args });
    return result(args);
  };
  return {
    spawn,
    calls,
    setResult: (next: InstallSpawnResult | ((args: SpawnCall) => Promise<InstallSpawnResult>)) => {
      result = typeof next === "function" ? next : async () => next;
    },
  };
}

function buildRig(
  fixture: Fixture,
  overrides: Partial<{
    afterWrite: () => void | Promise<void>;
    spawn: InstallSpawn;
    piCommand: (args: readonly string[]) => string[] | null;
  }> = {},
) {
  const broadcasts: Array<Record<string, unknown>> = [];
  const status = fakeStatusSource();
  const { logger, lines } = recordingLogger();
  let afterWriteCalls = 0;
  const service = new McpServersService({
    config: fixture.config,
    lock: createLimiter(1),
    statusRunner: status.source,
    broadcast: (message) => {
      broadcasts.push(message as Record<string, unknown>);
      status.events.push("broadcast");
    },
    logger,
    afterWrite: async () => {
      afterWriteCalls++;
      status.events.push("afterWrite");
      await overrides.afterWrite?.();
    },
    spawn: overrides.spawn,
    piCommand: overrides.piCommand ?? ((args) => ["pi", ...args]),
  });
  return {
    service,
    status,
    broadcasts,
    lines,
    afterWriteCalls: () => afterWriteCalls,
  };
}

describe("isOAuthCapableEntry (P8)", () => {
  it("is true only for HTTP entries without an Authorization header and without auth.provider", () => {
    expect(isOAuthCapableEntry({ url: "https://example.com/mcp" })).toBe(true);
    expect(isOAuthCapableEntry({ url: "https://example.com/mcp", headers: {} })).toBe(true);
    expect(
      isOAuthCapableEntry({
        url: "https://example.com/mcp",
        headers: { "X-Api-Key": "k" },
      }),
    ).toBe(true);

    expect(isOAuthCapableEntry({ command: "node", args: ["s.js"] })).toBe(false);
    // Pi's loader picks HTTP when a hand-edited entry has both url and command.
    expect(isOAuthCapableEntry({ url: "https://example.com/mcp", command: "node" })).toBe(true);
    expect(
      isOAuthCapableEntry({ url: "https://example.com/mcp", command: "node", type: "stdio" }),
    ).toBe(false);
    expect(
      isOAuthCapableEntry({
        url: "https://example.com/mcp",
        headers: { Authorization: "Bearer x" },
      }),
    ).toBe(false);
    expect(
      isOAuthCapableEntry({
        url: "https://example.com/mcp",
        headers: { authorization: "${TOKEN}" },
      }),
    ).toBe(false);
    expect(
      isOAuthCapableEntry({ url: "https://example.com/mcp", auth: { provider: "github" } }),
    ).toBe(false);
    expect(isOAuthCapableEntry(null)).toBe(false);
  });

  it("is false for an entry the mirror rejects (Pi does not load it, so logout would fail)", () => {
    expect(isOAuthCapableEntry({ type: "sse", url: "https://example.com/mcp" })).toBe(false);
    expect(isOAuthCapableEntry({ url: "ftp://example.com/mcp" })).toBe(false);
    expect(
      isOAuthCapableEntry({ url: "https://example.com/mcp", oauth: { clientRegistration: "x" } }),
    ).toBe(false);
    expect(isOAuthCapableEntry({ url: "https://example.com/mcp" })).toBe(true);
  });

  it("is false for an invalid name or the second of two -/_ colliding names", () => {
    const http = { url: "https://example.com/mcp" };
    expect(isOAuthCapableEntry(http, "bad name")).toBe(false);
    const servers = { "a-b": http, a_b: http };
    expect(isOAuthCapableEntry(http, "a-b", servers)).toBe(true);
    expect(isOAuthCapableEntry(http, "a_b", servers)).toBe(false);
  });

  it("still treats an entry with trimmable CR/LF in a header value as loaded by Pi", () => {
    expect(
      isOAuthCapableEntry({
        url: "https://example.com/mcp",
        headers: { "X-Key": "abc\n" },
      }),
    ).toBe(true);
  });

  it("follows Pi's loader when a hand-edited entry has both url and command", () => {
    const servers = {
      "a-b": { url: "https://example.com/mcp", command: "node" },
      a_b: { url: "https://example.com/mcp" },
    };
    // Pi loads a-b as HTTP (url wins over command), so a_b is the colliding entry it does not load.
    expect(isOAuthCapableEntry(servers["a-b"], "a-b", servers)).toBe(true);
    expect(isOAuthCapableEntry(servers.a_b, "a_b", servers)).toBe(false);

    const stdioServers = {
      "s-1": { url: "https://example.com/mcp", command: "node", type: "stdio" },
      s_1: { url: "https://example.com/mcp" },
    };
    // With type "stdio", Pi loads s-1 as stdio, so s_1 is the colliding entry it does not load.
    expect(isOAuthCapableEntry(stdioServers["s-1"], "s-1", stdioServers)).toBe(false);
    expect(isOAuthCapableEntry(stdioServers.s_1, "s_1", stdioServers)).toBe(false);
  });
});

describe("McpServersService list", () => {
  it("lists a missing file as an empty config with the derived paths and reads builtinDisabled", async () => {
    const fixture = await makeFixture();
    const rig = buildRig(fixture);

    const empty = await rig.service.list();
    expect(empty).toMatchObject({
      ok: true,
      configPath: join(fixture.agentDir, "mcp.json"),
      logPath: join(fixture.agentDir, "mcp.log"),
      servers: [],
      builtinDisabled: false,
    });
    expect(empty.autoEnableCodemode).toBeUndefined();
    expect(rig.service.configPath).toBe(join(fixture.agentDir, "mcp.json"));
    expect(rig.service.logPath).toBe(join(fixture.agentDir, "mcp.log"));

    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ extensions: ["-builtin:mcp"] }),
      "utf8",
    );
    await writeConfig(fixture.configPath, {
      autoEnableCodemode: false,
      mcpServers: { local: { command: "node", args: ["server.js"] } },
    });

    const listed = await rig.service.list();
    expect(listed.ok).toBe(true);
    expect(listed.builtinDisabled).toBe(true);
    expect(listed.autoEnableCodemode).toBe(false);
    expect(listed.servers?.map((server) => server.name)).toEqual(["local"]);
  });

  it("answers config_unreadable with paths on a damaged file and every write leaves it unchanged", async () => {
    const fixture = await makeFixture();
    const damaged = '{"mcpServers": {"a": {"command": "node"}},';
    await writeFile(fixture.configPath, damaged, "utf8");
    const rig = buildRig(fixture);

    const listed = await rig.service.list();
    expect(listed).toMatchObject({
      ok: false,
      error: "config_unreadable",
      configPath: fixture.configPath,
      logPath: join(fixture.agentDir, "mcp.log"),
    });
    expect(listed.message).toBeTruthy();
    expect(listed.servers).toBeUndefined();

    const attempts = [
      await rig.service.save({ name: "a", mode: "add", entry: { command: "node" } }),
      await rig.service.patch({ name: "a", expectedHash: "x", enabled: false }),
      await rig.service.remove({ name: "a", expectedHash: "x", signOut: false }),
      await rig.service.importServers({ servers: { b: { command: "node" } }, replace: {} }),
      await rig.service.setOptions(true),
      await rig.service.signOut("a"),
    ];
    for (const attempt of attempts) {
      expect(attempt.ok).toBe(false);
      expect(attempt.error).toBe("config_unreadable");
    }
    expect(await readFile(fixture.configPath, "utf8")).toBe(damaged);
    expect(rig.broadcasts).toEqual([]);
    expect(rig.status.statusCalls).toEqual([]);
    expect(rig.afterWriteCalls()).toBe(0);
  });
});

describe("McpServersService secret handling", () => {
  it("sends no text from a damaged mcp.json in an answer, a push or a log (a secret next to the fault)", async () => {
    const fixture = await makeFixture();
    const secret = "ghp_secretTokenValue0123";
    await writeFile(
      fixture.configPath,
      `{\n  "mcpServers": {\n    "docs": { "command": "npx", "env": { "GITHUB_TOKEN": ${secret} } }\n  }\n}\n`,
      "utf8",
    );
    const { logger, lines } = recordingLogger();
    const broadcasts: unknown[] = [];
    // The real runner with the same file: `pi mcp list --json` reports Pi's own config error for
    // it, which quotes the source around the fault.
    const runner = new McpStatusRunner({
      config: fixture.config,
      logger,
      piCommand: () => ["pi", "mcp", "list", "--json"],
      spawn: async () => ({
        exitCode: 1,
        stderr: "",
        stdout: JSON.stringify({
          servers: [],
          errors: [
            `${fixture.configPath}: Unexpected token 'g', ..."GITHUB_TOKEN": ${secret}} }"... is not valid JSON`,
          ],
        }),
      }),
    });
    const service = new McpServersService({
      config: fixture.config,
      lock: createLimiter(1),
      statusRunner: runner,
      broadcast: (message) => broadcasts.push(message),
      logger,
      piCommand: (args) => ["pi", ...args],
    });

    const answers = [
      await service.list(),
      await service.save({ name: "other", mode: "add", entry: { command: "node" } }),
      await service.signOut("docs"),
    ];
    const snapshot = await service.status({ refresh: true });

    expect(JSON.stringify({ answers, broadcasts, lines, snapshot })).not.toContain(secret);
    expect(answers[0]).toMatchObject({
      ok: false,
      error: "config_unreadable",
      message: "invalid JSON",
    });
    expect(snapshot.configErrors).toEqual([`${fixture.configPath}: invalid JSON`]);
    expect(broadcasts).toEqual([{ type: "mcp_servers_status_update", status: snapshot }]);
  });
});

describe("McpServersService writes", () => {
  it("save add writes the file, then broadcasts, invalidates, starts a status run and calls afterWrite in order", async () => {
    const fixture = await makeFixture();
    const rig = buildRig(fixture);

    const result = await rig.service.save({
      name: "alpha",
      mode: "add",
      entry: { command: "node", args: ["server.js"], env: { TOKEN: "${TOKEN}" } },
    });

    expect(result.ok).toBe(true);
    expect(result.servers?.map((server) => server.name)).toEqual(["alpha"]);
    expect(result.servers?.[0]?.env).toEqual({ TOKEN: { kind: "reference", value: "${TOKEN}" } });

    const stored = await readConfig(fixture.configPath);
    expect((stored.mcpServers as Record<string, unknown>).alpha).toEqual({
      command: "node",
      args: ["server.js"],
      env: { TOKEN: "${TOKEN}" },
    });

    expect(rig.broadcasts).toEqual([{ type: "mcp_servers_changed", reason: "mutation" }]);
    expect(rig.status.invalidations()).toBe(1);
    expect(rig.status.statusCalls).toHaveLength(1);
    expect(rig.afterWriteCalls()).toBe(1);
    expect(rig.status.events).toEqual(["broadcast", "invalidate", "status", "afterWrite"]);
  });

  it("does not await afterWrite and survives a rejecting hook", async () => {
    const fixture = await makeFixture();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pendingRig = buildRig(fixture, { afterWrite: () => gate });
    const saved = await pendingRig.service.save({
      name: "alpha",
      mode: "add",
      entry: { command: "node" },
    });
    expect(saved.ok).toBe(true);
    expect(pendingRig.afterWriteCalls()).toBe(1);
    release?.();

    const failingRig = buildRig(fixture, {
      afterWrite: () => {
        throw new Error("reload exploded");
      },
    });
    const second = await failingRig.service.save({
      name: "beta",
      mode: "add",
      entry: { command: "node" },
    });
    expect(second.ok).toBe(true);
    expect(
      failingRig.lines.some(
        (line) =>
          line.obj !== undefined &&
          line.obj !== null &&
          typeof line.obj === "object" &&
          "err" in line.obj &&
          (line.obj as { err?: string }).err === "reload exploded",
      ),
    ).toBe(true);
  });

  it("refuses a replace with a stale hash without broadcasting, starting a status run or writing", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: { alpha: { command: "node", args: ["one.js"] } },
    });
    const before = await readFile(fixture.configPath, "utf8");
    const rig = buildRig(fixture);

    const stale = await rig.service.save({
      name: "alpha",
      mode: "replace",
      entry: { command: "node", args: ["two.js"] },
      expectedHash: "not-the-hash",
    });
    expect(stale.ok).toBe(false);
    expect(stale.error).toBe("stale");
    expect(stale.servers?.map((server) => server.name)).toEqual(["alpha"]);
    expect(await readFile(fixture.configPath, "utf8")).toBe(before);
    expect(rig.broadcasts).toEqual([]);
    expect(rig.status.statusCalls).toEqual([]);
    expect(rig.afterWriteCalls()).toBe(0);

    const exists = await rig.service.save({
      name: "alpha",
      mode: "add",
      entry: { command: "node" },
    });
    expect(exists.error).toBe("exists");
  });

  it("patch and setOptions write, answer with the new view, and broadcast", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: { alpha: { command: "node", enabled: true } },
    });
    const rig = buildRig(fixture);
    const hash = entryHash({ command: "node", enabled: true });

    const patched = await rig.service.patch({
      name: "alpha",
      expectedHash: hash,
      enabled: false,
      exposure: "deferred",
    });
    expect(patched.ok).toBe(true);
    expect(patched.servers?.[0]).toMatchObject({ enabled: false, exposure: "deferred" });
    expect((await readConfig(fixture.configPath)).mcpServers).toEqual({
      alpha: { command: "node", enabled: false, exposure: "deferred" },
    });

    const options = await rig.service.setOptions(true);
    expect(options.ok).toBe(true);
    expect(options.autoEnableCodemode).toBe(true);
    expect((await readConfig(fixture.configPath)).autoEnableCodemode).toBe(true);

    const cleared = await rig.service.setOptions(null);
    expect(cleared.ok).toBe(true);
    expect(cleared.autoEnableCodemode).toBeUndefined();
    expect((await readConfig(fixture.configPath)).autoEnableCodemode).toBeUndefined();
    expect(rig.broadcasts).toHaveLength(3);
  });

  it("import writes every entry in one write", async () => {
    const fixture = await makeFixture();
    const rig = buildRig(fixture);

    const imported = await rig.service.importServers({
      servers: {
        one: { command: "node", args: ["one.js"] },
        two: { url: "https://example.com/mcp" },
      },
      replace: {},
    });
    expect(imported.ok).toBe(true);
    expect(imported.servers?.map((server) => server.name).toSorted()).toEqual(["one", "two"]);
    expect(rig.broadcasts).toEqual([{ type: "mcp_servers_changed", reason: "mutation" }]);
    expect(rig.status.statusCalls).toHaveLength(1);
  });

  it("forwards status snapshots as mcp_servers_status_update and stops after dispose", async () => {
    const fixture = await makeFixture();
    const rig = buildRig(fixture);
    const running: McpStatusSnapshot = { state: "running", servers: [], configErrors: [] };

    rig.status.emit(running);
    expect(rig.broadcasts).toEqual([{ type: "mcp_servers_status_update", status: running }]);

    rig.service.dispose();
    rig.status.emit(READY_STATUS);
    expect(rig.broadcasts).toHaveLength(1);
  });

  it("never logs secret values, args or URLs, and logs operation/name/outcome", async () => {
    const fixture = await makeFixture();
    const { logger, lines } = recordingLogger();
    const service = new McpServersService({
      config: fixture.config,
      lock: createLimiter(1),
      statusRunner: fakeStatusSource().source,
      broadcast: () => undefined,
      logger,
      piCommand: (args) => ["pi", ...args],
    });

    await service.save({
      name: "stdio",
      mode: "add",
      entry: {
        command: "node",
        args: ["--token", "secret-arg-token"],
        env: { API_KEY: "secret-env-token" },
      },
    });
    await service.save({
      name: "http",
      mode: "add",
      entry: {
        url: "https://example.com/mcp?token=secret-url-token",
        headers: { Authorization: "Bearer secret-header-token" },
      },
    });
    await service.signOut("stdio");

    expect(lines.length).toBeGreaterThanOrEqual(3);
    const serialized = JSON.stringify(lines);
    for (const secret of [
      "secret-arg-token",
      "secret-env-token",
      "secret-url-token",
      "secret-header-token",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    const saveLine = lines.find(
      (line) =>
        line.obj !== undefined &&
        typeof line.obj === "object" &&
        (line.obj as { operation?: string }).operation === "save" &&
        (line.obj as { name?: string }).name === "stdio",
    );
    expect(saveLine?.obj).toMatchObject({ operation: "save", name: "stdio", outcome: "ok" });
    const signOutLine = lines.find(
      (line) =>
        line.obj !== undefined &&
        typeof line.obj === "object" &&
        (line.obj as { operation?: string }).operation === "sign_out",
    );
    expect(signOutLine?.obj).toMatchObject({ operation: "sign_out", outcome: "not_oauth" });
  });
});

describe("McpServersService remove and sign out", () => {
  const oauthEntry = { url: "https://example.com/mcp", headers: { "X-Api-Key": "k" } };

  it("remove with signOut runs pi mcp logout first with the agents env and then removes the entry", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const spawn = fakeSpawn({
      exitCode: 0,
      stderr: "",
      stdout: 'No stored credentials for MCP server "docs".\n',
    });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });

    expect(result.ok).toBe(true);
    expect(result.servers).toEqual([]);
    expect(spawn.calls).toHaveLength(1);
    const call = spawn.calls[0];
    expect(call?.command).toEqual(["pi", "mcp", "logout", "--", "docs"]);
    expect(call?.cwd).toBe(fixture.agentDir);
    expect(call?.env.PI_CODING_AGENT_DIR).toBe(fixture.agentDir);
    expect(call?.env.MCP_TEST_FLAG).toBe("from-config");
    expect(call?.timeoutMs).toBe(MCP_LOGOUT_TIMEOUT_MS);

    expect(await readConfig(fixture.configPath)).toEqual({ mcpServers: {} });
    expect(rig.broadcasts).toEqual([{ type: "mcp_servers_changed", reason: "mutation" }]);
    expect(rig.status.statusCalls).toHaveLength(1);
    expect(rig.afterWriteCalls()).toBe(1);
  });

  it("remove with a failing logout answers sign_out_failed and keeps the entry and file unchanged", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const before = await readFile(fixture.configPath, "utf8");
    const spawn = fakeSpawn({ exitCode: 1, stderr: 'No MCP server named "docs".' });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("sign_out_failed");
    expect(result.message).toBe("pi mcp logout failed with exit code 1");
    expect(result.message).not.toContain("No MCP server named");
    expect(await readFile(fixture.configPath, "utf8")).toBe(before);
    expect(rig.broadcasts).toEqual([]);
    expect(rig.status.statusCalls).toEqual([]);
    expect(rig.afterWriteCalls()).toBe(0);
  });

  it("maps logout timeout to sign_out_failed and spawn failures to spawn_failed, keeping the entry", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });

    const timedOut = fakeSpawn({ exitCode: null, stderr: "", timedOut: true });
    const timedOutRig = buildRig(fixture, { spawn: timedOut.spawn });
    const timedOutRes = await timedOutRig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    expect(timedOutRes.error).toBe("sign_out_failed");

    const throwing = fakeSpawn(() => Promise.reject(new Error("ENOENT")));
    const throwingRig = buildRig(fixture, { spawn: throwing.spawn });
    const throwingRes = await throwingRig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    expect(throwingRes.error).toBe("spawn_failed");

    const unresolvedRig = buildRig(fixture, { piCommand: () => null });
    const unresolvedRes = await unresolvedRig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    expect(unresolvedRes.error).toBe("spawn_failed");

    expect((await readConfig(fixture.configPath)).mcpServers).toEqual({ docs: oauthEntry });
  });

  it("remove with signOut on a non-OAuth entry removes without spawning", async () => {
    const fixture = await makeFixture();
    const local = { command: "node", args: ["server.js"] };
    await writeConfig(fixture.configPath, { mcpServers: { local } });
    const spawn = fakeSpawn({ exitCode: 1, stderr: "should not run" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "local",
      expectedHash: entryHash(local),
      signOut: true,
    });
    expect(result.ok).toBe(true);
    expect(spawn.calls).toEqual([]);
    expect(await readConfig(fixture.configPath)).toEqual({ mcpServers: {} });
  });

  it("remove with signOut on an invalid HTTP entry (legacy sse) removes without spawning logout", async () => {
    const fixture = await makeFixture();
    const legacy = { type: "sse", url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, { mcpServers: { legacy } });
    const spawn = fakeSpawn({ exitCode: 1, stderr: 'No MCP server named "legacy".' });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "legacy",
      expectedHash: entryHash(legacy),
      signOut: true,
    });
    expect(result.ok).toBe(true);
    expect(spawn.calls).toEqual([]);
    expect(await readConfig(fixture.configPath)).toEqual({ mcpServers: {} });
  });

  it("standalone signOut answers not_oauth for an invalid HTTP entry without spawning", async () => {
    const fixture = await makeFixture();
    const legacy = { type: "sse", url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, { mcpServers: { legacy } });
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    await expect(rig.service.signOut("legacy")).resolves.toMatchObject({
      ok: false,
      error: "not_oauth",
    });
    expect(spawn.calls).toEqual([]);
  });

  it("standalone signOut answers not_found / not_oauth and signs out OAuth entries without writing the file", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: {
        local: { command: "node" },
        authhdr: { url: "https://example.com/mcp", headers: { Authorization: "Bearer x" } },
        provider: { url: "https://example.com/mcp", auth: { provider: "github" } },
        docs: oauthEntry,
      },
    });
    const before = await readFile(fixture.configPath, "utf8");
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    await expect(rig.service.signOut("missing")).resolves.toMatchObject({
      ok: false,
      error: "not_found",
    });
    await expect(rig.service.signOut("local")).resolves.toMatchObject({
      ok: false,
      error: "not_oauth",
    });
    await expect(rig.service.signOut("authhdr")).resolves.toMatchObject({
      ok: false,
      error: "not_oauth",
    });
    await expect(rig.service.signOut("provider")).resolves.toMatchObject({
      ok: false,
      error: "not_oauth",
    });
    expect(spawn.calls).toEqual([]);

    await expect(rig.service.signOut("docs")).resolves.toEqual({ ok: true });
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.command).toEqual(["pi", "mcp", "logout", "--", "docs"]);
    expect(await readFile(fixture.configPath, "utf8")).toBe(before);
    expect(rig.broadcasts).toEqual([]);
    // A successful sign-out invalidates the cached snapshot and starts one status run.
    expect(rig.status.invalidations()).toBe(1);
    expect(rig.status.statusCalls).toHaveLength(1);
  });

  it("close() ends an in-flight pi mcp logout child and stops the snapshot subscription", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const pidFile = join(fixture.home, "logout.pid");
    const rig = buildRig(fixture, {
      piCommand: () => ["sh", "-c", 'echo $$ > "$1"; exec sleep 60', "sh", pidFile],
    });

    const removing = rig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    const pid = await readPid(pidFile);
    leftovers.push(pid);
    expect(isAlive(pid)).toBe(true);

    await rig.service.close();

    expect(isAlive(pid)).toBe(false);
    await expect(removing).resolves.toMatchObject({ ok: false, error: "sign_out_failed" });
    expect(await readConfig(fixture.configPath)).toEqual({ mcpServers: { docs: oauthEntry } });
    rig.status.emit(READY_STATUS);
    expect(rig.broadcasts).toEqual([]);
  }, 15000);

  it("remove with signOut does not run logout for an invalid name or the second -/_ collision", async () => {
    const fixture = await makeFixture();
    const http = { url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, {
      mcpServers: { "bad name": http, "a-b": http, a_b: http },
    });
    const spawn = fakeSpawn({ exitCode: 1, stderr: "should not run" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const invalidName = await rig.service.remove({
      name: "bad name",
      expectedHash: entryHash(http),
      signOut: true,
    });
    expect(invalidName.ok).toBe(true);
    expect(spawn.calls).toEqual([]);

    const secondCollision = await rig.service.remove({
      name: "a_b",
      expectedHash: entryHash(http),
      signOut: true,
    });
    expect(secondCollision.ok).toBe(true);
    expect(spawn.calls).toEqual([]);
    expect(Object.keys((await readConfig(fixture.configPath)).mcpServers as object)).toEqual([
      "a-b",
    ]);
  });

  it("remove with signOut still logs out an OAuth entry whose header value has trimmable CR/LF", async () => {
    const fixture = await makeFixture();
    const entry = { url: "https://example.com/mcp", headers: { "X-Key": "abc\n" } };
    await writeConfig(fixture.configPath, { mcpServers: { docs: entry } });
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "docs",
      expectedHash: entryHash(entry),
      signOut: true,
    });
    expect(result.ok).toBe(true);
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.command).toEqual(["pi", "mcp", "logout", "--", "docs"]);
  });

  it("remove with signOut skips a second -/_ collision when the first has both url and command", async () => {
    const fixture = await makeFixture();
    const first = { url: "https://example.com/mcp", command: "node" };
    const second = { url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, { mcpServers: { "a-b": first, a_b: second } });
    const spawn = fakeSpawn({ exitCode: 1, stderr: "should not run" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "a_b",
      expectedHash: entryHash(second),
      signOut: true,
    });
    expect(result.ok).toBe(true);
    expect(spawn.calls).toEqual([]);
    expect(Object.keys((await readConfig(fixture.configPath)).mcpServers as object)).toEqual([
      "a-b",
    ]);
  });

  it("standalone signOut answers not_oauth for a second -/_ collision without spawning", async () => {
    const fixture = await makeFixture();
    const http = { url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, { mcpServers: { "a-b": http, a_b: http } });
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    await expect(rig.service.signOut("a_b")).resolves.toMatchObject({
      ok: false,
      error: "not_oauth",
    });
    expect(spawn.calls).toEqual([]);
  });

  it("passes -- before names starting with - and refuses -h and --help without spawning", async () => {
    const fixture = await makeFixture();
    const http = { url: "https://example.com/mcp" };
    await writeConfig(fixture.configPath, {
      mcpServers: { "-l": http, "-h": http, "--help": http },
    });
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    await expect(rig.service.signOut("-l")).resolves.toEqual({ ok: true });
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.command).toEqual(["pi", "mcp", "logout", "--", "-l"]);

    await expect(rig.service.signOut("-h")).resolves.toMatchObject({
      ok: false,
      error: "sign_out_failed",
    });
    await expect(rig.service.signOut("--help")).resolves.toMatchObject({
      ok: false,
      error: "sign_out_failed",
    });
    expect(spawn.calls).toHaveLength(1);
  });

  it("refreshes status after a successful logout even when the removal is then refused", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const spawn = fakeSpawn(async () => {
      // An external edit lands while logout runs, so the removal's hash check is stale.
      await writeConfig(fixture.configPath, {
        mcpServers: { docs: { ...oauthEntry, description: "edited elsewhere" } },
      });
      return { exitCode: 0, stderr: "" };
    });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.remove({
      name: "docs",
      expectedHash: entryHash(oauthEntry),
      signOut: true,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("stale");
    expect(spawn.calls).toHaveLength(1);
    expect(rig.status.invalidations()).toBe(1);
    expect(rig.status.statusCalls).toHaveLength(1);
    expect(rig.afterWriteCalls()).toBe(0);
  });

  it("standalone signOut maps a non-zero exit to sign_out_failed and leaves the cached status alone", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const spawn = fakeSpawn({ exitCode: 1, stderr: "logout broke" });
    const rig = buildRig(fixture, { spawn: spawn.spawn });
    await expect(rig.service.signOut("docs")).resolves.toMatchObject({
      ok: false,
      error: "sign_out_failed",
      message: "pi mcp logout failed with exit code 1",
    });
    expect(rig.status.invalidations()).toBe(0);
    expect(rig.status.statusCalls).toEqual([]);
  });

  it("does not forward pi mcp logout stderr, such as a damaged mcp-auth.json line", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const secret = "ghp_AUTHSECRETTOKEN0123456789";
    const spawn = fakeSpawn({
      exitCode: 1,
      stderr: `<anonymous_script>:1\n{"k": ${secret}}\n      ^\nSyntaxError: Unexpected token 'g', "{"k": ${secret.slice(0, 10)}"... is not valid JSON`,
    });
    const rig = buildRig(fixture, { spawn: spawn.spawn });

    const result = await rig.service.signOut("docs");
    expect(result).toEqual({
      ok: false,
      error: "sign_out_failed",
      message: "pi mcp logout failed with exit code 1",
    });
    expect(JSON.stringify({ result, lines: rig.lines })).not.toContain(secret);
    expect(JSON.stringify(rig.lines)).not.toContain("<anonymous_script>");
  });
});

describe("McpServersService agent dir", () => {
  it("uses an inherited PI_CODING_AGENT_DIR when neither piHome nor a provider override is set", async () => {
    const home = await mkdtemp(join(tmpdir(), "pi-studio-mcp-service-env-"));
    tempDirs.push(home);
    const inherited = join(home, "inherited-agent");
    const previous = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = inherited;
    try {
      const config = persistedConfigSchema.parse({});
      const doc = { mcpServers: { docs: { url: "https://example.com/mcp" } } };
      await mkdir(inherited, { recursive: true });
      await writeFile(join(inherited, "mcp.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
      const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
      const rig = buildRig(
        { home, agentDir: inherited, configPath: join(inherited, "mcp.json"), config },
        { spawn: spawn.spawn },
      );

      expect(rig.service.agentDir).toBe(inherited);
      expect(rig.service.configPath).toBe(join(inherited, "mcp.json"));
      await expect(rig.service.list()).resolves.toMatchObject({
        ok: true,
        configPath: join(inherited, "mcp.json"),
      });

      await expect(rig.service.signOut("docs")).resolves.toEqual({ ok: true });
      expect(spawn.calls[0]?.cwd).toBe(inherited);
      expect(spawn.calls[0]?.env.PI_CODING_AGENT_DIR).toBe(inherited);
    } finally {
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
    }
  });
});

describe("McpServersService spawn env", () => {
  it("sets PI_CODING_AGENT_DIR to the resolved agent dir last, overriding a relative override", async () => {
    const home = await mkdtemp(join(tmpdir(), "pi-studio-mcp-service-relative-"));
    tempDirs.push(home);
    const agentDir = join(home, "agent");
    await mkdir(agentDir, { recursive: true });
    const relativeOverride = relative(process.cwd(), agentDir);
    const config = persistedConfigSchema.parse({
      agents: { providers: { pi: { env: { PI_CODING_AGENT_DIR: relativeOverride } } } },
    });
    const doc = { mcpServers: { docs: { url: "https://example.com/mcp" } } };
    await writeFile(join(agentDir, "mcp.json"), `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    const spawn = fakeSpawn({ exitCode: 0, stderr: "" });
    const rig = buildRig(
      { home, agentDir, configPath: join(agentDir, "mcp.json"), config },
      { spawn: spawn.spawn },
    );

    expect(rig.service.agentDir).toBe(agentDir);
    await expect(rig.service.signOut("docs")).resolves.toEqual({ ok: true });
    expect(spawn.calls[0]?.cwd).toBe(agentDir);
    expect(spawn.calls[0]?.env.PI_CODING_AGENT_DIR).toBe(agentDir);
  });
});

describe("McpServersService status", () => {
  it("delegates to the status runner and returns an unavailable snapshot as a value", async () => {
    const fixture = await makeFixture();
    const unavailable: McpStatusSnapshot = {
      state: "unavailable",
      reason: "spawn_failed",
      servers: [],
      configErrors: [],
    };
    const status = fakeStatusSource(unavailable);
    const service = new McpServersService({
      config: fixture.config,
      lock: createLimiter(1),
      statusRunner: status.source,
      broadcast: () => undefined,
    });
    await expect(service.status({ refresh: true })).resolves.toEqual(unavailable);
    expect(status.statusCalls).toEqual([{ refresh: true }]);
  });
});

describe("form type preservation on disk (A)", () => {
  it.each(["stdio", "http", "streamable-http"])(
    "saving without type preserves stored %s and kept secrets",
    async (type) => {
      const fixture = await makeFixture();
      const stdio = type === "stdio";
      const stored = stdio
        ? { type, command: "node", env: { TOKEN: "stored-secret" } }
        : { type, url: "https://example.com/mcp", headers: { Authorization: "stored-secret" } };
      await writeConfig(fixture.configPath, { mcpServers: { s: stored } });
      const rig = buildRig(fixture);
      const result = await rig.service.save({
        name: "s",
        mode: "replace",
        expectedHash: entryHash(stored),
        entry: stdio
          ? { command: "node", description: "edited" }
          : { url: "https://example.com/mcp", description: "edited" },
        keepSecrets: stdio ? { env: ["TOKEN"] } : { headers: ["Authorization"] },
      });
      expect(result.ok).toBe(true);
      expect((await readConfig(fixture.configPath)).mcpServers).toEqual({
        s: { ...stored, description: "edited" },
      });
      expect(JSON.stringify(result)).not.toContain("stored-secret");
    },
  );
});
