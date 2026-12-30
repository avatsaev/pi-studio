import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  mcpServersImportResponseSchema,
  mcpServersListResponseSchema,
  mcpServersPatchResponseSchema,
  mcpServersRemoveResponseSchema,
  mcpServersSaveResponseSchema,
  mcpServersSetOptionsResponseSchema,
  mcpServersSignOutResponseSchema,
  mcpServersStatusResponseSchema,
  type McpStatusSnapshot,
} from "@av-pi-studio/protocol";
import { afterEach, describe, expect, it } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import type { InstallSpawn, InstallSpawnResult } from "../extensions/sync-executor.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import { createLimiter } from "../util/concurrency.js";
import { HandlerRegistry, routeTextFrame } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import { entryHash } from "./mcp-operations.js";
import { registerMcpServersHandlers } from "./mcp-rpc.js";
import { McpServersService, type McpStatusSource } from "./mcp-service.js";
import { McpStatusRunner } from "./mcp-status.js";

const tempDirs: string[] = [];

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

interface Fixture {
  home: string;
  agentDir: string;
  configPath: string;
  config: PersistedConfig;
}

async function makeFixture(): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "pi-studio-mcp-rpc-"));
  tempDirs.push(home);
  const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pi-home") } });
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

interface FakeSession {
  sent: unknown[];
  send: (env: unknown) => void;
}

function fakeSession(): FakeSession & Session {
  const sent: unknown[] = [];
  return { sent, send: (env: unknown) => sent.push(env) } as unknown as FakeSession & Session;
}

function fakeStatusSource(snapshot: McpStatusSnapshot) {
  const statusCalls: Array<{ refresh?: boolean } | undefined> = [];
  const listeners = new Set<(snapshot: McpStatusSnapshot) => void>();
  let invalidations = 0;
  let current = snapshot;
  const source: McpStatusSource = {
    status: async (options) => {
      statusCalls.push(options);
      return current;
    },
    invalidate: () => {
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

const READY: McpStatusSnapshot = {
  state: "ready",
  checkedAt: 1,
  durationMs: 1,
  servers: [],
  configErrors: [],
};

function fakeSpawn(initial: InstallSpawnResult) {
  const calls: Parameters<InstallSpawn>[0][] = [];
  const spawn: InstallSpawn = async (args) => {
    calls.push(args);
    return initial;
  };
  return { spawn, calls };
}

function boot(
  fixture: Fixture,
  options: Partial<{
    spawn: InstallSpawn;
    piCommand: (args: readonly string[]) => string[] | null;
    statusRunner: McpStatusSource;
  }> = {},
) {
  const sessions: (FakeSession & Session)[] = [];
  const registry = new HandlerRegistry();
  const { logger, lines } = recordingLogger();
  const status = fakeStatusSource(READY);
  const service = new McpServersService({
    config: fixture.config,
    lock: createLimiter(1),
    statusRunner: options.statusRunner ?? status.source,
    broadcast: (message) => {
      for (const session of sessions) session.send({ type: "session", message });
    },
    logger,
    spawn: options.spawn,
    piCommand: options.piCommand ?? ((args) => ["pi", ...args]),
  });
  registerMcpServersHandlers(registry, { service, logger });
  return { registry, sessions, service, logger, lines, status };
}

async function dispatch(
  registry: HandlerRegistry,
  message: Record<string, unknown>,
  session: FakeSession & Session = fakeSession(),
): Promise<{ session: FakeSession & Session; response: Record<string, unknown> }> {
  const requestId = message.requestId ?? "r1";
  await routeTextFrame(
    session,
    JSON.stringify({ type: "session", message: { ...message, requestId } }),
    registry,
  );
  const envelope = session.sent.at(-1) as { type: string; message: Record<string, unknown> };
  return { session, response: envelope?.message };
}

function messageType(env: unknown): string | undefined {
  if (typeof env !== "object" || env === null || !("message" in env)) return undefined;
  const { message } = env as { message: unknown };
  if (typeof message !== "object" || message === null || !("type" in message)) return undefined;
  const { type } = message as { type: unknown };
  return typeof type === "string" ? type : undefined;
}

async function rpcList(registry: HandlerRegistry) {
  const { response } = await dispatch(registry, { type: "mcp_servers_list_request" });
  return mcpServersListResponseSchema.parse(response);
}

async function rpcSave(registry: HandlerRegistry, payload: Record<string, unknown>) {
  const { response } = await dispatch(registry, { type: "mcp_servers_save_request", ...payload });
  return mcpServersSaveResponseSchema.parse(response);
}

describe("mcp_servers_list_request", () => {
  it("lists the file under the temp pi-home with paths and secret-safe views", async () => {
    const fixture = await makeFixture();
    const { registry } = boot(fixture);

    const empty = await rpcList(registry);
    expect(empty).toMatchObject({
      ok: true,
      configPath: join(fixture.agentDir, "mcp.json"),
      logPath: join(fixture.agentDir, "mcp.log"),
      servers: [],
      builtinDisabled: false,
    });

    await writeConfig(fixture.configPath, {
      mcpServers: {
        local: {
          command: "node",
          args: ["server.js"],
          env: { TOKEN: "${TOKEN}", LITERAL: "secret-env-value" },
        },
      },
    });
    const listed = await rpcList(registry);
    expect(listed.ok).toBe(true);
    expect(listed.servers).toHaveLength(1);
    const surface = JSON.stringify(listed);
    expect(surface).not.toContain("secret-env-value");
    expect(listed.servers?.[0]?.env).toEqual({
      TOKEN: { kind: "reference", value: "${TOKEN}" },
      LITERAL: { kind: "set" },
    });
  });

  it("answers config_unreadable with paths on a damaged file", async () => {
    const fixture = await makeFixture();
    await writeFile(fixture.configPath, "{ nope", "utf8");
    const { registry } = boot(fixture);
    const listed = await rpcList(registry);
    expect(listed).toMatchObject({
      ok: false,
      error: "config_unreadable",
      configPath: fixture.configPath,
      logPath: join(fixture.agentDir, "mcp.log"),
    });
  });
});

describe("mcp_servers_save_request", () => {
  it("writes the file and broadcasts mcp_servers_changed to every session before the response; starts a status run", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);
    const caller = fakeSession();
    const other = fakeSession();
    rig.sessions.push(caller, other);

    const { response } = await dispatch(
      rig.registry,
      {
        type: "mcp_servers_save_request",
        name: "alpha",
        mode: "add",
        entry: { command: "node", args: ["server.js"], env: { TOKEN: "${TOKEN}" } },
      },
      caller,
    );
    const parsed = mcpServersSaveResponseSchema.parse(response);
    expect(parsed.ok).toBe(true);
    expect(parsed.servers?.map((server) => server.name)).toEqual(["alpha"]);
    expect((await readConfig(fixture.configPath)).mcpServers).toEqual({
      alpha: { command: "node", args: ["server.js"], env: { TOKEN: "${TOKEN}" } },
    });

    for (const session of [caller, other]) {
      const changed = session.sent.findIndex((env) => messageType(env) === "mcp_servers_changed");
      expect(changed, "mcp_servers_changed broadcast should reach every session").not.toBe(-1);
      const payload = (session.sent[changed] as { message: Record<string, unknown> }).message;
      expect(payload).toEqual({ type: "mcp_servers_changed", reason: "mutation" });
    }
    const pushIndex = caller.sent.findIndex((env) => messageType(env) === "mcp_servers_changed");
    const responseIndex = caller.sent.findIndex(
      (env) => messageType(env) === "mcp_servers_save_response",
    );
    expect(responseIndex).toBeGreaterThan(pushIndex);
    expect(rig.status.invalidations()).toBe(1);
    expect(rig.status.statusCalls).toHaveLength(1);

    const running: McpStatusSnapshot = { state: "running", servers: [], configErrors: [] };
    rig.status.emit(running);
    for (const session of [caller, other]) {
      expect(
        session.sent.some(
          (env) =>
            messageType(env) === "mcp_servers_status_update" &&
            (env as { message: { status: McpStatusSnapshot } }).message.status === running,
        ),
      ).toBe(true);
    }
  });

  it("rejects malformed requests and invalid entries with error invalid, never rpc_error, and logs no secrets", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const malformed = [
      { name: "alpha", mode: "add" },
      {
        name: "alpha",
        mode: "add",
        entry: { command: "node", url: "https://example.com/mcp" },
      },
      {
        name: "alpha",
        mode: "add",
        entry: { command: "node", env: { TOKEN: "secret-token" } },
        keepSecrets: { env: [1] },
      },
    ];
    for (const payload of malformed) {
      const res = await rpcSave(rig.registry, payload);
      expect(res.type).toBe("mcp_servers_save_response");
      expect(res.ok).toBe(false);
      expect(res.error).toBe("invalid");
    }

    const invalidName = await rpcSave(rig.registry, {
      name: "bad name",
      mode: "add",
      entry: { command: "node" },
    });
    expect(invalidName).toMatchObject({ ok: false, error: "invalid" });

    expect(JSON.stringify(rig.lines)).not.toContain("secret-token");
  });

  it("keeps secrets off the wire and out of logs when saving", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const res = await rpcSave(rig.registry, {
      name: "stdio",
      mode: "add",
      entry: {
        command: "node",
        args: ["--token", "secret-arg-token"],
        env: { API_KEY: "secret-env-token" },
      },
    });
    expect(res.ok).toBe(true);
    expect(JSON.stringify(res)).not.toContain("secret-env-token");
    const listed = await rpcList(rig.registry);
    expect(JSON.stringify(listed)).not.toContain("secret-env-token");
    expect(listed.servers?.[0]?.env).toEqual({ API_KEY: { kind: "set" } });
    expect(JSON.stringify(rig.lines)).not.toContain("secret-arg-token");
    expect(JSON.stringify(rig.lines)).not.toContain("secret-env-token");

    const http = await rpcSave(rig.registry, {
      name: "http",
      mode: "add",
      entry: {
        url: "https://example.com/mcp?token=secret-url-token",
        headers: { Authorization: "Bearer secret-header-token" },
      },
    });
    expect(http.ok).toBe(true);
    expect(JSON.stringify(http)).not.toContain("secret-header-token");
    expect(JSON.stringify(rig.lines)).not.toContain("secret-header-token");
    expect(JSON.stringify(rig.lines)).not.toContain("secret-url-token");
  });

  it("answers stale for a replace with the wrong hash and keeps the file", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: { alpha: { command: "node", args: ["one.js"] } },
    });
    const before = await readFile(fixture.configPath, "utf8");
    const rig = boot(fixture);
    const res = await rpcSave(rig.registry, {
      name: "alpha",
      mode: "replace",
      entry: { command: "node", args: ["two.js"] },
      expectedHash: "nope",
    });
    expect(res).toMatchObject({ ok: false, error: "stale" });
    expect(await readFile(fixture.configPath, "utf8")).toBe(before);
    expect(rig.status.statusCalls).toEqual([]);
  });
});

describe("mcp_servers_patch_request / set_options / import", () => {
  it("patches enabled and exposure, sets options and imports entries", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: { alpha: { command: "node", enabled: true } },
    });
    const rig = boot(fixture);

    const patchRes = await dispatch(rig.registry, {
      type: "mcp_servers_patch_request",
      name: "alpha",
      expectedHash: entryHash({ command: "node", enabled: true }),
      enabled: false,
      exposure: null,
    });
    const patched = mcpServersPatchResponseSchema.parse(patchRes.response);
    expect(patched.ok).toBe(true);
    expect(patched.servers?.[0]).toMatchObject({ name: "alpha", enabled: false });

    const optionsRes = await dispatch(rig.registry, {
      type: "mcp_servers_set_options_request",
      autoEnableCodemode: true,
    });
    const options = mcpServersSetOptionsResponseSchema.parse(optionsRes.response);
    expect(options).toMatchObject({ ok: true, autoEnableCodemode: true });

    const importRes = await dispatch(rig.registry, {
      type: "mcp_servers_import_request",
      servers: {
        one: { command: "node", args: ["one.js"] },
        two: { url: "https://example.com/mcp" },
      },
      replace: {},
    });
    const imported = mcpServersImportResponseSchema.parse(importRes.response);
    expect(imported.ok).toBe(true);
    expect(imported.servers?.map((server) => server.name).toSorted()).toEqual([
      "alpha",
      "one",
      "two",
    ]);
  });

  it("rejects malformed patch, set_options and import requests with error invalid", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const patch = mcpServersPatchResponseSchema.parse(
      (
        await dispatch(rig.registry, {
          type: "mcp_servers_patch_request",
          name: "alpha",
        })
      ).response,
    );
    expect(patch).toMatchObject({ ok: false, error: "invalid" });

    const options = mcpServersSetOptionsResponseSchema.parse(
      (await dispatch(rig.registry, { type: "mcp_servers_set_options_request" })).response,
    );
    expect(options).toMatchObject({ ok: false, error: "invalid" });

    const imported = mcpServersImportResponseSchema.parse(
      (
        await dispatch(rig.registry, {
          type: "mcp_servers_import_request",
          servers: [],
          replace: {},
        })
      ).response,
    );
    expect(imported).toMatchObject({ ok: false, error: "invalid" });
  });

  it("names every invalid server with its reason when an import is refused", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const { response } = await dispatch(rig.registry, {
      type: "mcp_servers_import_request",
      servers: {
        good: { command: "node" },
        "bad name": { command: "node" },
        both: { command: "node", url: "https://example.com/mcp" },
        badType: { command: "node", args: 5 },
        badUrl: { url: "ftp://example.com/mcp" },
      },
      replace: {},
    });
    const refused = mcpServersImportResponseSchema.parse(response);
    expect(refused).toMatchObject({ ok: false, error: "invalid" });
    const message = refused.message ?? "";
    expect(message).toContain('bad name (must contain only letters, digits, "_" and "-")');
    expect(message).toContain('both (has both "command" and "url"; use one (stdio or HTTP))');
    expect(message).toContain("badType (args: ");
    expect(message).toContain("badUrl (url must be an http or https URL)");
    expect(message).not.toContain("good (");
    // Nothing was written.
    expect(await readFile(fixture.configPath, "utf8").catch(() => undefined)).toBeUndefined();
  });

  it("names a -/_ collision even when another imported entry fails the mirror", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const { response } = await dispatch(rig.registry, {
      type: "mcp_servers_import_request",
      servers: {
        "a-b": { command: "node" },
        a_b: { command: "node", url: "https://example.com/mcp" },
      },
      replace: {},
    });
    const refused = mcpServersImportResponseSchema.parse(response);
    expect(refused).toMatchObject({ ok: false, error: "invalid" });
    const message = refused.message ?? "";
    expect(message).toContain("a-b");
    expect(message).toContain("a_b");
    expect(message).toContain("collides");
    expect(message).toContain('has both "command" and "url"');
    expect(await readFile(fixture.configPath, "utf8").catch(() => undefined)).toBeUndefined();
  });

  it("refuses an import entry named __proto__ before Zod's record drops it", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);
    const session = fakeSession();
    const message = JSON.parse(
      '{"type":"mcp_servers_import_request","requestId":"r1","servers":{"__proto__":{"command":"node"},"good":{"command":"node"}},"replace":{}}',
    ) as Record<string, unknown>;
    await routeTextFrame(session, JSON.stringify({ type: "session", message }), rig.registry);
    const envelope = session.sent.at(-1) as { message: Record<string, unknown> };
    const refused = mcpServersImportResponseSchema.parse(envelope.message);
    expect(refused).toMatchObject({ ok: false, error: "invalid" });
    expect(refused.message).toContain("__proto__");
    expect(await readFile(fixture.configPath, "utf8").catch(() => undefined)).toBeUndefined();
    expect(rig.lines.some((line) => JSON.stringify(line).includes("__proto__"))).toBe(false);
  });
});

describe("mcp_servers_remove_request / sign_out", () => {
  const oauthEntry = { url: "https://example.com/mcp" };

  it("remove with a failing sign-out answers sign_out_failed and keeps the entry", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const before = await readFile(fixture.configPath, "utf8");
    const spawn = fakeSpawn({ exitCode: 1, stderr: 'No MCP server named "docs".' });
    const rig = boot(fixture, { spawn: spawn.spawn });
    const caller = fakeSession();
    rig.sessions.push(caller);

    const { response } = await dispatch(
      rig.registry,
      {
        type: "mcp_servers_remove_request",
        name: "docs",
        expectedHash: entryHash(oauthEntry),
        signOut: true,
      },
      caller,
    );
    const parsed = mcpServersRemoveResponseSchema.parse(response);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toBe("sign_out_failed");
    expect(parsed.message).toBe("pi mcp logout failed with exit code 1");
    expect(JSON.stringify(parsed)).not.toContain("No MCP server named");
    expect(spawn.calls).toHaveLength(1);
    expect(spawn.calls[0]?.command).toEqual(["pi", "mcp", "logout", "--", "docs"]);
    expect(await readFile(fixture.configPath, "utf8")).toBe(before);
    expect(caller.sent.some((env) => messageType(env) === "mcp_servers_changed")).toBe(false);
    expect(rig.status.statusCalls).toEqual([]);
  });

  it("remove without sign-out deletes the entry and broadcasts before the response", async () => {
    const fixture = await makeFixture();
    const local = { command: "node" };
    await writeConfig(fixture.configPath, { mcpServers: { local } });
    const rig = boot(fixture);
    const caller = fakeSession();
    rig.sessions.push(caller);

    const { response } = await dispatch(
      rig.registry,
      {
        type: "mcp_servers_remove_request",
        name: "local",
        expectedHash: entryHash(local),
        signOut: false,
      },
      caller,
    );
    const parsed = mcpServersRemoveResponseSchema.parse(response);
    expect(parsed.ok).toBe(true);
    expect(parsed.servers).toEqual([]);
    expect(await readConfig(fixture.configPath)).toEqual({ mcpServers: {} });
    const pushIndex = caller.sent.findIndex((env) => messageType(env) === "mcp_servers_changed");
    const responseIndex = caller.sent.findIndex(
      (env) => messageType(env) === "mcp_servers_remove_response",
    );
    expect(responseIndex).toBeGreaterThan(pushIndex);
  });

  it("answers not_oauth for a stdio entry and not_found for an unknown name", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, {
      mcpServers: { local: { command: "node" } },
    });
    const rig = boot(fixture);

    const stdio = mcpServersSignOutResponseSchema.parse(
      (
        await dispatch(rig.registry, {
          type: "mcp_servers_sign_out_request",
          name: "local",
        })
      ).response,
    );
    expect(stdio).toMatchObject({ ok: false, error: "not_oauth" });

    const missing = mcpServersSignOutResponseSchema.parse(
      (
        await dispatch(rig.registry, {
          type: "mcp_servers_sign_out_request",
          name: "nope",
        })
      ).response,
    );
    expect(missing).toMatchObject({ ok: false, error: "not_found" });

    const malformed = mcpServersSignOutResponseSchema.parse(
      (await dispatch(rig.registry, { type: "mcp_servers_sign_out_request" })).response,
    );
    expect(malformed).toMatchObject({ ok: false, error: "invalid" });
  });

  it("signs out an OAuth entry when pi mcp logout exits 0", async () => {
    const fixture = await makeFixture();
    await writeConfig(fixture.configPath, { mcpServers: { docs: oauthEntry } });
    const spawn = fakeSpawn({ exitCode: 0, stderr: "", stdout: "No stored credentials.\n" });
    const rig = boot(fixture, { spawn: spawn.spawn });
    const { response } = await dispatch(rig.registry, {
      type: "mcp_servers_sign_out_request",
      name: "docs",
    });
    const parsed = mcpServersSignOutResponseSchema.parse(response);
    expect(parsed.ok).toBe(true);
    expect(spawn.calls).toHaveLength(1);
  });
});

describe("mcp_servers_status_request", () => {
  it("answers ok:true with an unavailable status when pi cannot be spawned, and pushes one update when the run finishes", async () => {
    const fixture = await makeFixture();
    const statusRunner = new McpStatusRunner({
      config: fixture.config,
      piCommand: () => null,
      spawn: async () => ({ exitCode: 0, stderr: "" }),
    });
    const rig = boot(fixture, { statusRunner });
    const caller = fakeSession();
    rig.sessions.push(caller);

    const { response } = await dispatch(
      rig.registry,
      { type: "mcp_servers_status_request", refresh: true },
      caller,
    );
    const parsed = mcpServersStatusResponseSchema.parse(response);
    expect(parsed.ok).toBe(true);
    expect(parsed.status).toMatchObject({
      state: "unavailable",
      reason: "spawn_failed",
      servers: [],
      configErrors: [],
    });

    const updates = caller.sent
      .filter((env) => messageType(env) === "mcp_servers_status_update")
      .map((env) => (env as { message: { status: McpStatusSnapshot } }).message.status);
    // The push is sent when a run finishes only (`mcp_servers_status_update` replaces the panel's
    // snapshot); nothing is pushed while a run is in flight.
    expect(updates.map((status) => status.state)).toEqual(["unavailable"]);
  });

  it("answers ok:true with a ready snapshot from the runner and rejects a malformed refresh", async () => {
    const fixture = await makeFixture();
    const rig = boot(fixture);

    const ready = mcpServersStatusResponseSchema.parse(
      (await dispatch(rig.registry, { type: "mcp_servers_status_request" })).response,
    );
    expect(ready.ok).toBe(true);
    expect(ready.status).toMatchObject({ state: "ready" });

    const malformed = mcpServersStatusResponseSchema.parse(
      (
        await dispatch(rig.registry, {
          type: "mcp_servers_status_request",
          refresh: "yes",
        })
      ).response,
    );
    expect(malformed).toMatchObject({ ok: false, error: "invalid" });
  });
});
