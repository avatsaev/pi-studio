import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { agentCalls } from "../test-support/answer-then-run.js";
import { noStreams } from "../test-support/stream-sink.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, type McpReloadControl } from "./agent-service.js";
import { MockAgentClient, MockAgentSession } from "./providers/mock/mock-provider.js";
import type { AgentSession } from "./provider-contract.js";
import { McpReloadTracker } from "../mcp/mcp-reload-tracker.js";
import { SlashCommandOperationsService } from "./slash-command-operations.js";
import { handleShake } from "./shake-handler.js";
import { SessionOperationsService } from "./session-operations.js";

/**
 * Changes to `mcp.json` reach live agents by fingerprint (sprint-203/t002;
 * swe/features/mcp-servers.md § Applying changes to agents, D15/P3), against the mock provider —
 * the daemon wiring the bootstrap builds: `McpReloadTracker` (injected as `McpReloadControl`)
 * marks each spawn's pre-start fingerprint, `AgentService` reloads between `startSession` and
 * `executeTurn`, and the tracker's `reloadIdleAgents` is what the MCP service calls `afterWrite`.
 *
 * The tracker's own rules (one reload per session, failure counts as applied) are
 * `mcp/mcp-reload-tracker.test.ts`; the reload command itself against a real Pi is
 * `providers/pi/reload-resources.pi.test.ts`.
 */

const NOW = "2026-12-26T12:00:00.000Z";

let dir: string;
let configPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "agent-mcp-reload-"));
  configPath = join(dir, "mcp.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

async function setup(opts: { turnDelayMs?: number } = {}): Promise<{
  manager: AgentManager;
  client: MockAgentClient;
  tracker: McpReloadTracker;
  service: AgentService;
  slash: SlashCommandOperationsService;
  calls: ReturnType<typeof agentCalls>;
  spawns: () => number;
}> {
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    deleteAgent: () => Promise.resolve(true),
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  const client = new MockAgentClient({ turnDelayMs: opts.turnDelayMs ?? 0 });
  let spawns = 0;
  const createSession = client.createSession.bind(client);
  client.createSession = (config, launchContext, options) => {
    spawns += 1;
    return createSession(config, launchContext, options);
  };
  // Exactly what the daemon bootstrap builds: the tracker as `McpReloadControl`, its idle sweep
  // reading the manager's live, unclaimed, non-spawning sessions.
  const tracker: McpReloadControl = new McpReloadTracker({
    configPath,
    idleSessions: () =>
      manager
        .listAll()
        .flatMap((managed) =>
          managed.session !== null &&
          !manager.isClaimed(managed.record.id) &&
          !manager.isSpawning(managed.record.id)
            ? [managed.session]
            : [],
        ),
  });
  const service = new AgentService({
    manager,
    resolveClient: () => client,
    broadcast: () => {},
    streams: noStreams(),
    now: () => NOW,
    mcpReload: tracker,
  });
  const slash = new SlashCommandOperationsService({
    manager,
    resolveClient: () => client,
    service,
    broadcast: () => {},
    mcpReload: tracker,
  });
  return {
    manager,
    client,
    tracker,
    service,
    slash,
    calls: agentCalls(service),
    spawns: () => spawns,
  };
}

function sessionOf(manager: AgentManager, agentId: string): MockAgentSession {
  return manager.get(agentId)?.session as MockAgentSession;
}

/**
 * Record whether a reload or a run happened first on `session` (instance patches shadow the
 * prototype). With `opts.gateRun`, every turn's `run()` resolves only when the gate does — the
 * claim is held meanwhile, so a turn the test holds open cannot finish by itself.
 */
function traceOrder(
  session: AgentSession,
  opts: { gateRun?: Promise<void> } = {},
): {
  order: string[];
} {
  const order: string[] = [];
  const run = session.run.bind(session);
  session.run = (prompt, opts2) => {
    order.push("run");
    const done = run(prompt, opts2);
    return opts.gateRun ? opts.gateRun.then(() => done) : done;
  };
  const reload = session.reloadResources?.bind(session);
  if (reload)
    session.reloadResources = () => {
      order.push("reload");
      return reload();
    };
  return { order };
}

/** Write a new `mcp.json` (every call a different size, so the fingerprint always changes). */
const writeConfig = (generation: number): Promise<void> =>
  writeFile(configPath, `{"mcpServers":{"s${generation}":{}}}`, "utf8");

/** The daemon's `afterWrite` (the MCP service calls `tracker.reloadIdleAgents()`). */
const afterWrite = (tracker: McpReloadTracker): Promise<void> => tracker.reloadIdleAgents();

describe("a write reloads an idle live agent by fingerprint", () => {
  it("reloads once per change, and not again while the file is unchanged", async () => {
    const { manager, tracker, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    // The spawn marked the pre-start fingerprint (the file did not exist): no reload.
    expect(session.reloadResourcesCalls).toBe(0);

    await writeConfig(1);
    await afterWrite(tracker);
    expect(session.reloadResourcesCalls).toBe(1);

    // The applied fingerprint is the file as it is now: a second sweep, and a prompt, reload no more.
    await afterWrite(tracker);
    await calls.sendSettled({ agentId, prompt: "again" });
    expect(session.reloadResourcesCalls).toBe(1);

    await writeConfig(2);
    await afterWrite(tracker);
    expect(session.reloadResourcesCalls).toBe(2);
  });

  it("a hand edit (fingerprint change without a daemon write) reloads at the next prompt", async () => {
    const { manager, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const { order } = traceOrder(session);

    // Nobody calls the daemon: the file changes on disk only.
    await writeConfig(1);
    await calls.sendSettled({ agentId, prompt: "go" });
    expect(session.reloadResourcesCalls).toBe(1);
    expect(order).toEqual(["reload", "run"]);
  });
});

describe("a running agent is reloaded before its next prompt, not during its turn", () => {
  it("leaves a running agent alone and reloads it before the prompt that follows the turn", async () => {
    const { manager, tracker, service, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "one",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const gate = Promise.withResolvers<void>();
    const { order } = traceOrder(session, { gateRun: gate.promise });

    // Turn 2 runs (and stays running); the write (and the daemon's afterWrite) land while it runs.
    const turn = calls.send({ agentId, prompt: "two" });
    await vi.waitFor(() => expect(order).toContain("run"));
    await writeConfig(1);
    await afterWrite(tracker);
    expect(session.reloadResourcesCalls).toBe(0);
    gate.resolve();
    await turn;
    await service.turnSettled(agentId);
    await calls.sendSettled({ agentId, prompt: "three" });
    expect(session.reloadResourcesCalls).toBe(1);
    // The reload happened before the next prompt's turn, not inside it.
    expect(order).toEqual(["run", "reload", "run"]);
  });

  it("three writes during a turn become one reload at the next prompt", async () => {
    const { manager, tracker, service, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "one",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const gate = Promise.withResolvers<void>();
    const { order } = traceOrder(session, { gateRun: gate.promise });

    const turn = calls.send({ agentId, prompt: "two" });
    await vi.waitFor(() => expect(order).toContain("run"));
    for (const generation of [1, 2, 3]) {
      await writeConfig(generation);
      await afterWrite(tracker);
    }
    expect(session.reloadResourcesCalls).toBe(0);
    gate.resolve();
    await turn;
    await service.turnSettled(agentId);
    await calls.sendSettled({ agentId, prompt: "three" });
    expect(session.reloadResourcesCalls).toBe(1);
    expect(order).toEqual(["run", "reload", "run"]);
  });
});

describe("a prompt arriving during a reload waits for it", () => {
  it("does not run the turn until the in-flight reload has settled", async () => {
    const { manager, tracker, service, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const { order } = traceOrder(session);
    // First reload attempt gates: the sweep starts it, the prompt must wait for it.
    const gate = Promise.withResolvers<void>();
    let gated = true;
    const reload = session.reloadResources!.bind(session);
    session.reloadResources = () => {
      order.push("reload");
      if (gated) {
        gated = false;
        return gate.promise.then(() => true);
      }
      return reload();
    };

    await writeConfig(1);
    const sweep = afterWrite(tracker);
    await vi.waitFor(() => expect(order).toContain("reload"));

    const sent = await calls.send({ agentId, prompt: "go" });
    // The prompt was accepted, but the turn has not started while the reload is in flight.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["reload"]);
    gate.resolve();
    await sweep;
    await service.turnSettled(agentId);
    expect(sent.payload.agentId).toBe(agentId);
    expect(order).toEqual(["reload", "run"]);
    // The turn joined the in-flight reload instead of starting a second one.
    expect(session.reloadResourcesCalls).toBe(0);
  });
});

describe("an agent without a process", () => {
  it("is not spawned by the idle sweep, and its first spawn reads the file as it is", async () => {
    const { manager, tracker, calls, spawns } = await setup();
    // Deferred draft: persisted, never spawned.
    const created = await calls.create({ config: { provider: "mock", cwd: dir } });
    const agentId = created.payload.agentId;
    expect(manager.get(agentId)?.session).toBeNull();

    await writeConfig(1);
    await afterWrite(tracker);
    expect(manager.get(agentId)?.session).toBeNull();
    expect(spawns()).toBe(0);

    // The first spawn reads the file as it is now, so no reload runs before its first turn.
    await calls.sendSettled({ agentId, prompt: "hi" });
    expect(spawns()).toBe(1);
    expect(sessionOf(manager, agentId).reloadResourcesCalls).toBe(0);
  });
});

describe("never more than 2 reloads at once", () => {
  it("caps concurrent reloads across the idle sweep", async () => {
    const { manager, tracker, calls } = await setup();
    const agentIds: string[] = [];
    for (let i = 0; i < 4; i++) {
      const created = await calls.createSettled({
        config: { provider: "mock", cwd: dir },
        initialPrompt: `hi ${i}`,
      });
      agentIds.push(created.payload.agentId);
    }
    let active = 0;
    let max = 0;
    for (const agentId of agentIds) {
      const session = sessionOf(manager, agentId);
      const reload = session.reloadResources!.bind(session);
      session.reloadResources = async () => {
        active += 1;
        max = Math.max(max, active);
        await new Promise((resolve) => setTimeout(resolve, 10));
        const ok = await reload();
        active -= 1;
        return ok;
      };
    }

    await writeConfig(1);
    await afterWrite(tracker);
    expect(max).toBe(2);
  });
});

describe("compaction and fork on a live session await an in-flight reload", () => {
  it("compaction waits for the reload, then compacts", async () => {
    const { manager, tracker, slash, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const { order } = traceOrder(session);
    const gate = Promise.withResolvers<void>();
    const reload = session.reloadResources!.bind(session);
    session.reloadResources = () => {
      order.push("reload");
      return gate.promise.then(() => reload());
    };
    const compact = vi.spyOn(session, "compact");

    await writeConfig(1);
    const sweep = afterWrite(tracker);
    await vi.waitFor(() => expect(order).toContain("reload"));

    const request = slash.handleCompact({ agentId }, () => []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["reload"]);
    expect(compact).not.toHaveBeenCalled();
    gate.resolve();
    await sweep;
    await request;
    expect(compact).toHaveBeenCalled();
    expect(order[0]).toBe("reload");
  });

  it("fork waits for the reload before it reads and copies the session file", async () => {
    const { manager, client, tracker, slash, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const { order } = traceOrder(session);
    const gate = Promise.withResolvers<void>();
    const reload = session.reloadResources!.bind(session);
    session.reloadResources = () => {
      order.push("reload");
      return gate.promise.then(() => reload());
    };
    const forkSession = vi.spyOn(client, "forkSession");

    await writeConfig(1);
    const sweep = afterWrite(tracker);
    await vi.waitFor(() => expect(order).toContain("reload"));

    const request = slash.handleFork({ agentId, entryId: "mock-entry-0" }, () => []);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["reload"]);
    expect(forkSession).not.toHaveBeenCalled();
    gate.resolve();
    await sweep;
    await request;
    expect(forkSession).toHaveBeenCalled();
    expect(order[0]).toBe("reload");
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });

  it("shake waits for the reload before it closes the process", async () => {
    const { manager, client, tracker, service, calls } = await setup();
    const created = await calls.createSettled({
      config: { provider: "mock", cwd: dir },
      initialPrompt: "hi",
    });
    const agentId = created.payload.agentId;
    const session = sessionOf(manager, agentId);
    const { order } = traceOrder(session);
    const gate = Promise.withResolvers<void>();
    const reload = session.reloadResources!.bind(session);
    session.reloadResources = () => {
      order.push("reload");
      return gate.promise.then(() => reload());
    };
    const close = vi.spyOn(session, "close");

    await writeConfig(1);
    const sweep = afterWrite(tracker);
    await vi.waitFor(() => expect(order).toContain("reload"));

    const request = handleShake(
      {
        manager,
        resolveClient: () => client,
        service,
        streams: noStreams(),
        home: dir,
        hasPendingUi: () => false,
        mcpReload: tracker,
      },
      agentId,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual(["reload"]);
    expect(close).not.toHaveBeenCalled();
    gate.resolve();
    await sweep;
    await request;
    expect(close).toHaveBeenCalled();
    expect(order[0]).toBe("reload");
    // The process was closed: the next spawn (and its pre-spawn fingerprint) is the next reload unit.
    expect(manager.get(agentId)?.session).toBeNull();
  });
});

describe("the injected control", () => {
  it("the tracker satisfies the interface agent/ declares (bootstrap's injection)", () => {
    const tracker: McpReloadTracker = new McpReloadTracker({ configPath });
    const control: McpReloadControl = tracker;
    expect(control.beforeSpawn).toBeTypeOf("function");
    expect(control.markApplied).toBeTypeOf("function");
    expect(control.reloadIfChanged).toBeTypeOf("function");
    expect(control.awaitReload).toBeTypeOf("function");
  });
});

describe("review regressions: turns waiting for reload", () => {
  it.each(["stop", "archive", "delete"] as const)(
    "%s ends the waiting turn and releases its claim (5, 6)",
    async (action) => {
      const { manager, client, tracker, service, calls } = await setup();
      const {
        payload: { agentId },
      } = await calls.createSettled({
        config: { provider: "mock", cwd: dir },
        initialPrompt: "hi",
      });
      const session = sessionOf(manager, agentId);
      const run = vi.spyOn(session, "run");
      const gate = Promise.withResolvers<boolean>();
      session.reloadResources = () => gate.promise;
      await writeConfig(1);
      const sweep = afterWrite(tracker);
      await vi.waitFor(async () => {
        let done = false;
        void tracker.awaitReload(session).then(() => {
          done = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(done).toBe(false);
      });
      await calls.send({ agentId, prompt: "must not run" });
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        if (action === "stop") {
          const ops = new SessionOperationsService({
            manager,
            service,
            resolveClient: () => client,
            streams: noStreams(),
            broadcast: () => {},
          });
          expect(await ops.handleInterrupt({ agentId }, () => [])).toMatchObject({ ok: true });
        } else if (action === "archive") await manager.archiveAgent(agentId);
        else await manager.deleteAgent(agentId);
        await vi.waitFor(() => expect(manager.isClaimed(agentId)).toBe(false));
        expect(run).not.toHaveBeenCalled();
        if (action === "stop") {
          expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
          expect(
            manager.timelines
              .get(agentId)
              ?.allRows()
              .filter((r) => r.event.kind === "turn_canceled"),
          ).toHaveLength(1);
        }
      } finally {
        gate.resolve(true);
        await sweep;
        await service.turnSettled(agentId);
      }
      expect(run).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])(
    "import marks the pre-spawn fingerprint, edit during import=%s (8)",
    async (duringImport) => {
      const { manager, client, tracker, service, calls } = await setup();
      const source = await calls.createSettled({
        config: { provider: "mock", cwd: dir },
        initialPrompt: "hi",
      });
      const handle = sessionOf(manager, source.payload.agentId).describePersistence()!;
      const ops = new SessionOperationsService({
        manager,
        service,
        resolveClient: () => client,
        streams: noStreams(),
        broadcast: () => {},
        mcpReload: tracker,
      });
      const importSession = client.importSession.bind(client);
      if (duringImport)
        client.importSession = async (args) => {
          const result = await importSession(args);
          await writeConfig(1);
          return result;
        };
      const imported = (await ops.handleImport(
        { provider: "mock", cwd: dir, providerHandleId: handle.nativeHandle },
        () => [],
      )) as { agentId: string };
      const session = sessionOf(manager, imported.agentId);
      if (!duringImport) await writeConfig(1);
      await calls.sendSettled({ agentId: imported.agentId, prompt: "after import" });
      expect(session.reloadResourcesCalls).toBe(1);
    },
  );

  it.each(["new", "switch", "clone"] as const)(
    "%s waits for a reload before replacing the session (16)",
    async (operation) => {
      const { manager, tracker, slash, calls } = await setup();
      const {
        payload: { agentId },
      } = await calls.createSettled({
        config: { provider: "mock", cwd: dir },
        initialPrompt: "hi",
      });
      const session = sessionOf(manager, agentId);
      const method =
        operation === "new" ? "newSession" : operation === "switch" ? "switchSession" : "clone";
      // The mock doesn't implement these Pi session replacements; observe the daemon boundary.
      session[method] = vi.fn(async () => ({ cancelled: false }));
      const gate = Promise.withResolvers<boolean>();
      session.reloadResources = () => gate.promise;
      await writeConfig(1);
      const sweep = afterWrite(tracker);
      await vi.waitFor(async () => {
        let done = false;
        void tracker.awaitReload(session).then(() => {
          done = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(done).toBe(false);
      });
      const request =
        operation === "new"
          ? slash.handleNewSession({ agentId }, () => [])
          : operation === "switch"
            ? slash.handleSwitchSession({ agentId, sessionPath: "old.jsonl" }, () => [])
            : slash.handleClone({ agentId }, () => []);
      try {
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(session[method]).not.toHaveBeenCalled();
      } finally {
        gate.resolve(true);
        await Promise.all([sweep, request]);
      }
      expect(session[method]).toHaveBeenCalledOnce();
    },
  );
});

describe("session operations cannot outlive their reload wait (B)", () => {
  it.each([
    ["new", "timeout"],
    ["switch", "timeout"],
    ["clone", "timeout"],
    ["new", "stop"],
    ["switch", "stop"],
    ["clone", "stop"],
  ] as const)("%s %s releases its claim and never runs later", async (operation, action) => {
    const { manager, client, tracker, service, slash, calls } = await setup();
    const {
      payload: { agentId },
    } = await calls.createSettled({ config: { provider: "mock", cwd: dir }, initialPrompt: "hi" });
    const session = sessionOf(manager, agentId);
    const method =
      operation === "new" ? "newSession" : operation === "switch" ? "switchSession" : "clone";
    session[method] = vi.fn(async () => ({ cancelled: false }));
    const gate = Promise.withResolvers<boolean>();
    const started = Promise.withResolvers<void>();
    session.reloadResources = () => {
      started.resolve();
      return gate.promise;
    };
    await writeConfig(action === "timeout" ? 1 : 2);
    const sweep = tracker.reloadIdleAgents();
    await started.promise;
    vi.useFakeTimers();
    let error: unknown;
    let finished = false;
    const request = (
      operation === "new"
        ? slash.handleNewSession({ agentId }, () => [])
        : operation === "switch"
          ? slash.handleSwitchSession({ agentId, sessionPath: "old.jsonl" }, () => [])
          : slash.handleClone({ agentId }, () => [])
    )
      .catch((err) => {
        error = err;
      })
      .finally(() => {
        finished = true;
      });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(manager.isClaimed(agentId)).toBe(true);
      if (action === "stop") {
        const ops = new SessionOperationsService({
          manager,
          service,
          resolveClient: () => client,
          streams: noStreams(),
          broadcast: () => {},
        });
        expect(await ops.handleInterrupt({ agentId }, () => [])).toMatchObject({ ok: true });
        await vi.advanceTimersByTimeAsync(0);
      } else await vi.advanceTimersByTimeAsync(30000);
      expect(finished).toBe(true);
      expect(error).toMatchObject({
        message: expect.stringMatching(action === "stop" ? /cancel.*Stop/i : /timed out.*reload/i),
      });
      expect(manager.isClaimed(agentId)).toBe(false);
      expect(session[method]).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
      // A prompt is accepted even while the old reload is still stuck, not refused as busy.
      const ops = new SessionOperationsService({
        manager,
        service,
        resolveClient: () => client,
        streams: noStreams(),
        broadcast: () => {},
      });
      await calls.send({ agentId, prompt: "accepted before reload unblocks" });
      await ops.handleInterrupt({ agentId }, () => []);
      await service.turnSettled(agentId);
      expect(manager.isClaimed(agentId)).toBe(false);
    } finally {
      vi.useRealTimers();
      gate.resolve(true);
      await Promise.all([sweep, request]);
    }
    expect(session[method]).not.toHaveBeenCalled();
    await calls.sendSettled({ agentId, prompt: "works after failed operation" });
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });
});

describe("session-operation reload handoff races and cleanup (B)", () => {
  it.each([
    "stop-at-completion",
    "reload-rejected",
    "provider-rejected",
    "session-detached",
  ] as const)("%s releases claim and clears cancellation/timer state", async (scenario) => {
    const { manager, calls } = await setup();
    const {
      payload: { agentId },
    } = await calls.createSettled({ config: { provider: "mock", cwd: dir }, initialPrompt: "hi" });
    const session = sessionOf(manager, agentId);
    const gate = Promise.withResolvers<void>();
    const operation = vi.fn(async () => {
      expect(waitingService.cancelSessionOperationWait(agentId)).toBe(false);
      if (scenario === "provider-rejected") throw new Error("replacement failed");
      return "done";
    });
    // A minimal control isolates the reload-wait boundary from the tracker's never-throw rule.
    const control: McpReloadControl = {
      beforeSpawn: async () => "missing",
      markApplied: () => {},
      reloadIfChanged: async () => {},
      awaitReload: () => gate.promise,
    };
    const waitingService = new AgentService({
      manager,
      resolveClient: () => new MockAgentClient(),
      broadcast: () => {},
      streams: noStreams(),
      mcpReload: control,
    });
    vi.useFakeTimers();
    let error: unknown;
    const request = manager
      .runExclusive(agentId, "session", () =>
        waitingService.afterSessionOperationReload(agentId, session, operation),
      )
      .catch((err) => {
        error = err;
      });
    try {
      if (scenario === "reload-rejected") gate.reject(new Error("reload failed"));
      else {
        gate.resolve();
        if (scenario === "stop-at-completion") waitingService.cancelSessionOperationWait(agentId);
        else if (scenario === "session-detached") await manager.closeIdleSession(agentId);
      }
      await request;
      expect(error).toBeDefined();
      expect(manager.isClaimed(agentId)).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(waitingService.cancelSessionOperationWait(agentId)).toBe(false);
      expect(operation).toHaveBeenCalledTimes(scenario === "provider-rejected" ? 1 : 0);
    } finally {
      gate.resolve();
      vi.useRealTimers();
      await request;
    }
  });
});
