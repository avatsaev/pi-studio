import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { AgentSession } from "../agent/provider-contract.js";
import { fingerprint } from "./mcp-config.js";
import { MCP_RELOAD_CONCURRENCY, McpReloadTracker } from "./mcp-reload-tracker.js";

/**
 * `McpReloadTracker` unit tests (sprint-203/t002; swe/features/mcp-servers.md
 * § Applying changes to agents, D15/P3): per-session applied fingerprint, one reload per session
 * at a time, a failure counts as applied, the idle sweep capped at 2 concurrent reloads.
 *
 * The daemon-level behaviour against the mock provider (writes reaching idle agents, a running
 * agent's next prompt, the hand edit) is `agent/mcp-reload.test.ts`.
 */

let dir: string;
let configPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mcp-reload-tracker-"));
  configPath = join(dir, "mcp.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/**
 * A session whose `reloadResources` is a mock (counted, and `opts.reload` decides what it does);
 * without `opts.withReload` the session has no `reloadResources` at all.
 */
function fakeSession(
  opts: { id?: string; reload?: () => Promise<boolean>; withReload?: boolean } = {},
): AgentSession {
  const reloadResources =
    opts.withReload === false ? undefined : vi.fn(opts.reload ?? (() => Promise.resolve(true)));
  return {
    provider: "mock",
    id: opts.id ?? "s1",
    capabilities: {},
    run: () => Promise.resolve(),
    startTurn: () => Promise.resolve({ turnId: "t" }),
    subscribe: () => () => undefined,
    interrupt: () => Promise.resolve(),
    close: () => Promise.resolve(),
    getRuntimeInfo: () => ({ provider: "mock" }),
    describePersistence: () => null,
    reloadResources,
  } as unknown as AgentSession;
}

function reloadCalls(session: AgentSession): Mock {
  return session.reloadResources as unknown as Mock;
}

function tracker(
  opts: {
    idleSessions?: () => Iterable<AgentSession>;
    warn?: (ctx: unknown, message: string) => void;
  } = {},
): McpReloadTracker {
  return new McpReloadTracker({
    configPath,
    idleSessions: opts.idleSessions,
    logger: opts.warn ? { warn: opts.warn } : undefined,
  });
}

describe("applied fingerprint", () => {
  it("marks the pre-spawn fingerprint, so an unchanged file never reloads", async () => {
    const t = tracker();
    const fp = await t.beforeSpawn();
    const session = fakeSession();
    t.markApplied(session, fp);
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).not.toHaveBeenCalled();
  });

  it("a change after the mark reloads once, then the new fingerprint counts as applied", async () => {
    const t = tracker();
    const session = fakeSession();
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, '{"mcpServers":{}}', "utf8");
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
  });

  it("a session the tracker never saw start counts the current file as applied (no reload)", async () => {
    await writeFile(configPath, '{"mcpServers":{}}', "utf8");
    const t = tracker();
    const session = fakeSession();
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).not.toHaveBeenCalled();
    // And it is really marked: a further call with the same file still does not reload.
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).not.toHaveBeenCalled();
  });

  it("reloadIfChanged never throws, whatever reloadResources does", async () => {
    const t = tracker();
    const session = fakeSession({ reload: () => Promise.reject(new Error("boom")) });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await expect(t.reloadIfChanged(session)).resolves.toBeUndefined();
  });
});

describe("one reload per session at a time", () => {
  it("a caller that arrives while a reload is in flight waits for it instead of starting another", async () => {
    let release: (() => void) | undefined;
    const t = tracker();
    const session = fakeSession({
      reload: () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        }),
    });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const first = t.reloadIfChanged(session);
    const second = t.reloadIfChanged(session);
    // The reload is running; both callers wait on it.
    await vi.waitFor(() => expect(reloadCalls(session)).toHaveBeenCalledTimes(1));
    release?.();
    await Promise.all([first, second]);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
  });

  it("awaitReload resolves when the in-flight reload settles, at once when none is", async () => {
    let release: (() => void) | undefined;
    const t = tracker();
    const session = fakeSession({
      reload: () =>
        new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        }),
    });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const reload = t.reloadIfChanged(session);
    await vi.waitFor(() => expect(reloadCalls(session)).toHaveBeenCalledTimes(1));
    let awaited = false;
    void t.awaitReload(session).then(() => (awaited = true));
    // All pending microtasks flush, but the reload is still gated: not resolved yet.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(awaited).toBe(false);
    release?.();
    await reload;
    await vi.waitFor(() => expect(awaited).toBe(true));
    await expect(t.awaitReload(session)).resolves.toBeUndefined();
  });
});

describe("a failure counts as applied", () => {
  it("a thrown reload is not retried at the same fingerprint, and is logged", async () => {
    const warn = vi.fn();
    const t = tracker({ warn });
    const session = fakeSession({ reload: () => Promise.reject(new Error("pi exploded")) });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await t.reloadIfChanged(session);
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBe("mcp reload failed");
    const ctx = warn.mock.calls[0]?.[0] as { sessionId: string; provider: string };
    expect(ctx.sessionId).toBe("s1");
    // `mcp.json` holds secrets: neither its path nor its content may reach the log.
    expect(JSON.stringify(warn.mock.calls)).not.toContain(configPath);
  });

  it("an answered `false` counts as applied too, and is logged once", async () => {
    const warn = vi.fn();
    const t = tracker({ warn });
    const session = fakeSession({ reload: () => Promise.resolve(false) });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await t.reloadIfChanged(session);
    await t.reloadIfChanged(session);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBe("mcp reload not applied");
  });

  it("a session without reloadResources is left alone (marked, logged, no throw)", async () => {
    const warn = vi.fn();
    const t = tracker({ warn });
    const session = fakeSession({ withReload: false });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await expect(t.reloadIfChanged(session)).resolves.toBeUndefined();
    await expect(t.reloadIfChanged(session)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toBe("mcp reload skipped");
  });
});

describe("reloadIdleAgents", () => {
  it("reloads every session the getter offers, never more than 2 at a time", async () => {
    let active = 0;
    let max = 0;
    const sessions = [0, 1, 2, 3].map((n) =>
      fakeSession({
        id: `s${n}`,
        reload: async () => {
          active += 1;
          max = Math.max(max, active);
          await new Promise((resolve) => setTimeout(resolve, 5));
          active -= 1;
          return true;
        },
      }),
    );
    const t = tracker({ idleSessions: () => sessions });
    for (const session of sessions) t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await t.reloadIdleAgents();
    expect(reloadCalls(sessions[0] as AgentSession)).toHaveBeenCalledTimes(1);
    expect(max).toBe(MCP_RELOAD_CONCURRENCY);
    expect(max).toBeLessThanOrEqual(2);
  });

  it("without a getter, or with none offered, it does nothing", async () => {
    await expect(tracker().reloadIdleAgents()).resolves.toBeUndefined();
    await expect(tracker({ idleSessions: () => [] }).reloadIdleAgents()).resolves.toBeUndefined();
  });

  it("never throws, whatever a reload does", async () => {
    const session = fakeSession({ reload: () => Promise.reject(new Error("boom")) });
    const t = tracker({ idleSessions: () => [session] });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await expect(t.reloadIdleAgents()).resolves.toBeUndefined();
  });
});

describe("fingerprint source", () => {
  it("reads `<configPath>`'s ino:mtimeMs:size, 'missing' when absent — the spec's P3 shape", async () => {
    const t = tracker();
    await expect(t.beforeSpawn()).resolves.toBe("missing");
    await writeFile(configPath, "{}", "utf8");
    await expect(t.beforeSpawn()).resolves.toBe(await fingerprint(configPath));
    expect(await fingerprint(configPath)).toMatch(/^\d+:\d+(\.\d+)?:\d+$/);
  });
});

describe("review reload isolation and freshness", () => {
  it("two hung background reloads cannot delay a prompt's own reload (7)", async () => {
    const gate = Promise.withResolvers<boolean>();
    const hung = [
      fakeSession({ id: "hung1", reload: () => gate.promise }),
      fakeSession({ id: "hung2", reload: () => gate.promise }),
    ];
    const healthy = fakeSession();
    const t = tracker({ idleSessions: () => hung });
    for (const session of [...hung, healthy]) t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const sweep = t.reloadIdleAgents();
    await vi.waitFor(() =>
      hung.forEach((session) => expect(reloadCalls(session)).toHaveBeenCalledOnce()),
    );
    const prompt = t.reloadIfChanged(healthy);
    try {
      await vi.waitFor(() => expect(reloadCalls(healthy)).toHaveBeenCalledOnce(), { timeout: 200 });
    } finally {
      gate.resolve(true);
      await Promise.all([sweep, prompt]);
    }
  });

  it("a joining prompt rechecks the file after a running reload (17)", async () => {
    const gate = Promise.withResolvers<boolean>();
    let generationRead = "";
    const session = fakeSession({
      reload: async () => {
        generationRead = await readFile(configPath, "utf8");
        await gate.promise;
        return true;
      },
    });
    const t = tracker();
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const first = t.reloadIfChanged(session);
    await vi.waitFor(() => expect(generationRead).toBe("{}"));
    const next = '{"mcpServers":{}}';
    await writeFile(configPath, next, "utf8");
    const prompt = t.reloadIfChanged(session);
    gate.resolve(true);
    await Promise.all([first, prompt]);
    expect(generationRead).toBe(next);
    expect(reloadCalls(session)).toHaveBeenCalledTimes(2);
  });
});

describe("queued background candidates", () => {
  it("does not reload a candidate claimed or detached while waiting for a sweep slot", async () => {
    const gate = Promise.withResolvers<boolean>();
    const blocked = [
      fakeSession({ reload: () => gate.promise }),
      fakeSession({ reload: () => gate.promise }),
    ];
    const candidate = fakeSession();
    let idle = [...blocked, candidate];
    const t = tracker({ idleSessions: () => idle });
    for (const session of idle) t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const sweep = t.reloadIdleAgents();
    await vi.waitFor(() =>
      blocked.forEach((session) => expect(reloadCalls(session)).toHaveBeenCalledOnce()),
    );
    idle = blocked; // bootstrap excludes agents with a claim, or no longer attached
    gate.resolve(true);
    await sweep;
    expect(reloadCalls(candidate)).not.toHaveBeenCalled();
    await t.reloadIfChanged(candidate); // its own prompt still applies the edit
    expect(reloadCalls(candidate)).toHaveBeenCalledOnce();
  });

  it("reserves an immediate reload synchronously so session operations can await it", async () => {
    const gate = Promise.withResolvers<boolean>();
    const t = tracker();
    const session = fakeSession({ reload: () => gate.promise });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    const reload = t.reloadIfChanged(session);
    let settled = false;
    const waiter = t.awaitReload(session).then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);
    gate.resolve(true);
    await Promise.all([reload, waiter]);
    expect(settled).toBe(true);
  });

  it("provider errors containing credentials never enter reload logs", async () => {
    const warn = vi.fn();
    const secret = "credential-which-must-never-be-logged";
    const t = tracker({ warn });
    const session = fakeSession({
      reload: async () => {
        throw new Error(secret);
      },
    });
    t.markApplied(session, await t.beforeSpawn());
    await writeFile(configPath, "{}", "utf8");
    await t.reloadIfChanged(session);
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  });
});
