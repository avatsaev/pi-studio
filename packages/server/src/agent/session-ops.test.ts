import { randomUUID } from "node:crypto";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import type { AgentRecord } from "../persistence/entity-schemas.js";
import { agentCalls } from "../test-support/answer-then-run.js";
import { noStreams, watchAllStreams } from "../test-support/stream-sink.js";
import type { AgentClient, AgentSession } from "./provider-contract.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, spawnOrResumeSession } from "./agent-service.js";
import { MockAgentClient } from "./providers/mock/mock-provider.js";
import { SessionOperationsService } from "./session-operations.js";

const NOW = "2026-06-11T12:00:00.000Z";

function makeSetup(): {
  manager: AgentManager;
  service: AgentService;
  ops: SessionOperationsService;
  broadcasts: unknown[];
  saved: AgentRecord[];
} {
  const broadcasts: unknown[] = [];
  const saved: AgentRecord[] = [];
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: (r) => {
      saved.push(r);
      return Promise.resolve();
    },
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  const client = new MockAgentClient({ turnDelayMs: 0 });
  const service = new AgentService({
    manager,
    resolveClient: () => client,
    broadcast: (_, m) => broadcasts.push(m),
    streams: watchAllStreams((m) => broadcasts.push(m)),
    now: () => NOW,
  });
  const ops = new SessionOperationsService({
    manager,
    resolveClient: () => client,
    service,
    broadcast: (_, m) => broadcasts.push(m),
    streams: watchAllStreams((m) => broadcasts.push(m)),
    now: () => NOW,
  });
  return { manager, service, ops, broadcasts, saved };
}

async function createAgent(service: AgentService, prompt?: string): Promise<string> {
  const result = await agentCalls(service).createSettled({
    requestId: randomUUID(),
    config: { provider: "mock", cwd: "/work" },
    initialPrompt: prompt,
  });
  return result.payload.agentId;
}

describe("interrupt", () => {
  it("interrupts a running turn → turn_canceled → idle via ops.handleInterrupt", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service);
    // Force agent to running so interrupt has something to do.
    await manager.setStatus(agentId, "running");
    const result = (await ops.handleInterrupt({ agentId }, () => [])) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });

  it("session.interrupt yields turn_canceled when a turn is active", async () => {
    const { service, manager } = makeSetup();
    const agentId = await createAgent(service, "first"); // a completed turn
    const managed = manager.get(agentId)!;
    const events: string[] = [];
    managed.session!.subscribe((e) => events.push(e.kind));
    // Start a new turn without awaiting it, then interrupt.
    void managed.session!.startTurn("slow task");
    await managed.session!.interrupt();
    await new Promise((r) => setTimeout(r, 20));
    expect(events).toContain("turn_canceled");
  });

  it("self-heals a stuck 'running' record with no live session (e.g. after a daemon restart the boot-recovery reconciliation missed, or an agent stuck before this fix)", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    const managed = manager.get(agentId)!;
    // Simulate the state a mid-turn crash + un-reconciled restart would leave: no live session,
    // but the record still claims "running" — exactly what left Stop unable to do anything.
    managed.session = null;
    await manager.setStatus(agentId, "idle"); // legal step so the next transition is valid…
    managed.record = { ...managed.record, lastStatus: "running" }; // …then force the stuck state

    const result = (await ops.handleInterrupt({ agentId }, () => [])) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    expect(broadcasts).toContainEqual({ type: "agent_update", agentId, status: "idle" });
  });

  it("no-ops (ok: false) when there is no session and the record is already resting", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    manager.get(agentId)!.session = null;
    await manager.setStatus(agentId, "idle");
    const result = (await ops.handleInterrupt({ agentId }, () => [])) as Record<string, unknown>;
    expect(result.ok).toBe(false);
  });
});

describe("update agent", () => {
  it("updates title and labels without recreating the session", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const before = manager.get(agentId)!.session;
    await ops.handleUpdate({ agentId, title: "New Title", labels: { tag: "sprint" } }, () => []);
    expect(manager.get(agentId)?.record.title).toBe("New Title");
    expect(manager.get(agentId)?.record.labels.tag).toBe("sprint");
    // Session object is unchanged (not recreated).
    expect(manager.get(agentId)?.session).toBe(before);
  });

  it("actually persists the new title to disk, not just the in-memory record", async () => {
    const { service, ops, saved } = makeSetup();
    const agentId = await createAgent(service, "first");
    saved.length = 0; // drop the initial creation write
    await ops.handleUpdate({ agentId, title: "Renamed" }, () => []);
    expect(saved.some((r) => r.id === agentId && r.title === "Renamed")).toBe(true);
  });
  it("applies thinkingOptionId on a live session, then persists/broadcasts the EFFECTIVE level (sprint-070)", async () => {
    const { service, ops, manager, broadcasts, saved } = makeSetup();
    const agentId = await createAgent(service, "first");
    const applied: string[] = [];
    manager.get(agentId)!.session = {
      ...manager.get(agentId)!.session!,
      setThinkingOption: (id: string) => {
        applied.push(id);
        return Promise.resolve();
      },
      getRuntimeInfo: () => ({ provider: "mock", thinkingLevel: "off" }),
    } as unknown as AgentSession;
    saved.length = 0;

    await ops.handleUpdate({ agentId, thinkingOptionId: "high" }, () => []);

    expect(applied).toEqual(["high"]);
    // The stub clamps to `off`; the record and the broadcast must carry the effective value,
    // never the requested `high`.
    expect(manager.get(agentId)?.record.config?.thinkingOptionId).toBe("off");
    expect(saved.some((r) => r.id === agentId && r.config?.thinkingOptionId === "off")).toBe(true);
    expect(broadcasts).toContainEqual(
      expect.objectContaining({ type: "agent_update", agentId, thinkingLevel: "off" }),
    );
  });

  it("update without thinkingOptionId leaves the pinned level untouched and broadcasts nothing extra", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    await ops.handleUpdate({ agentId, title: "T" }, () => []);
    expect(manager.get(agentId)?.record.config?.thinkingOptionId).toBeUndefined();
    expect(
      broadcasts.some(
        (b) =>
          typeof b === "object" &&
          b !== null &&
          (b as Record<string, unknown>).type === "agent_update" &&
          "thinkingLevel" in (b as Record<string, unknown>),
      ),
    ).toBe(false);
  });
});

describe("resume", () => {
  it("resumes a closed agent via its persistence handle", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    // Simulate the agent being closed (no live session).
    const managedAgent = manager.get(agentId)!;
    managedAgent.record = {
      ...managedAgent.record,
      persistence: {
        provider: "mock",
        sessionId: "s1",
        nativeHandle: "mock:s1",
      } as AgentRecord["persistence"],
    };
    managedAgent.session = null;
    await manager.setStatus(agentId, "error");
    await manager.setStatus(agentId, "closed");
    // Force idle for test (closed → idle normally requires a new session).
    managedAgent.record = { ...managedAgent.record, lastStatus: "idle" };
    managedAgent.session = null;

    const result = (await ops.handleResume({ agentId }, () => [])) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    const resumed = manager.get(agentId)?.session;
    expect(resumed).not.toBeNull();
    // Regression: resume must carry the agent's original cwd, not fall back to "." (the daemon's
    // own cwd) — a lost cwd on resume made the agent silently answer questions like "what is
    // your pwd?" from the wrong directory after a daemon restart.
    expect(resumed?.getRuntimeInfo().extra?.cwd).toBe("/work");
  });

  it("first-spawns fresh when there is no persistence handle, even over an already-live session", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const before = manager.get(agentId)?.session;
    manager.get(agentId)!.record = { ...manager.get(agentId)!.record, persistence: undefined };

    const result = (await ops.handleResume({ agentId }, () => [])) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    const after = manager.get(agentId)?.session;
    expect(after).not.toBeNull();
    // Resume always forces a fresh process (deliberate "restart" semantics) — never reuses the
    // session that was already live going in.
    expect(after).not.toBe(before);
  });
});

describe("import", () => {
  it("seeds the timeline before publishing the agent", async () => {
    const { ops, manager } = makeSetup();
    const result = (await ops.handleImport(
      { provider: "mock", cwd: "/work", providerHandleId: "mock:imported" },
      () => [],
    )) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    const agentId = result.agentId as string;
    const managed = manager.get(agentId);
    expect(typeof managed?.record.persistence?.nativeHandle).toBe("string");
    expect(managed?.session).not.toBeNull();
  });
});

describe("send prompt", () => {
  it("lazily resumes from the persistence handle when no live session exists (post-restart)", async () => {
    const { service, manager } = makeSetup();
    const agentId = await createAgent(service, "first");

    // Simulate a daemon restart: the record survives on disk but the runtime session is gone
    // (agent-manager.ts#recover — "runtime is NOT auto-resumed").
    const managedAgent = manager.get(agentId)!;
    managedAgent.record = {
      ...managedAgent.record,
      persistence: {
        provider: "mock",
        sessionId: "s1",
        nativeHandle: "mock:s1",
      } as AgentRecord["persistence"],
    };
    managedAgent.session = null;

    const result = await agentCalls(service).sendSettled({ agentId, prompt: "second" });
    expect(result.payload.agentId).toBe(agentId);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    const resumed = manager.get(agentId)?.session;
    expect(resumed).not.toBeNull();
    // Regression: lazy resume on send must also carry the record's cwd.
    expect(resumed?.getRuntimeInfo().extra?.cwd).toBe("/work");
  });

  it("first-spawns fresh when there is no live session and no persistence handle (deferred draft's first send)", async () => {
    const { service, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const managedAgent = manager.get(agentId)!;
    managedAgent.record = { ...managedAgent.record, persistence: undefined };
    managedAgent.session = null;

    const result = await agentCalls(service).sendSettled({ agentId, prompt: "second" });
    expect(result.payload.agentId).toBe(agentId);
    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
    expect(manager.get(agentId)?.session).not.toBeNull();
  });

  // Regression (real repro): a provider auth failure (403 "Authentication failed: Please make sure
  // your API Key is valid.") ended the turn at status "error". Every later send in that same
  // conversation was then rejected before the turn even started — the turn opens with
  // `setStatus(running)`, and `error → running` was not an allowed transition — so the UI rendered
  // "failed to send" instantly and forever, even after the user fixed the key.
  it("accepts a new prompt after a turn failed, so a provider error does not wedge the conversation", async () => {
    const { service, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    await manager.setStatus(agentId, "error");

    await agentCalls(service).sendSettled({
      agentId,
      prompt: "retry after fixing the api key",
    });

    expect(manager.get(agentId)?.record.lastStatus).toBe("idle");
  });

  // Regression: `session.run` can reject instead of ending with a terminal event (a Pi ack rejected
  // at preflight — bad credentials, provider 403/429). The status update used to sit after the
  // await on the happy path only, so the rejection skipped it and pinned the agent at "running"
  // forever: the composer then offers Steer instead of Send, steering with no live turn answers
  // `{ok:false}`, and every later message rendered "failed to send".
  it("settles status to error (not a stuck running) when the provider run rejects outright", async () => {
    const { service, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const managed = manager.get(agentId)!;
    const boom = new Error("403 Authentication failed: Please make sure your API Key is valid.");
    managed.session = {
      ...managed.session!,
      subscribe: () => () => {},
      run: () => Promise.reject(boom),
    } as unknown as AgentSession;

    await agentCalls(service).sendSettled({ agentId, prompt: "go" });

    expect(manager.timelines.get(agentId)?.allRows().at(-1)?.event).toEqual({
      kind: "turn_failed",
      error: boom.message,
    });
    expect(manager.get(agentId)?.record.lastStatus).toBe("error");
    // …and the conversation is still usable: the next send is accepted rather than rejected.
    await manager.setStatus(agentId, "running");
  });

  it("replays a materialized draft's pinned model on first spawn", async () => {
    const { manager } = makeSetup();
    const setProviderModelCalls: Array<[string, string]> = [];
    const fakeSession = {
      provider: "mock",
      id: "fake-session",
      capabilities: {},
      subscribe: () => () => {},
      run: () => Promise.resolve(),
      getRuntimeInfo: () => ({ provider: "mock", model: "picked-model" }),
      describePersistence: () => ({
        provider: "mock",
        sessionId: "fake-session",
        nativeHandle: "mock:fake-session",
      }),
      close: () => Promise.resolve(),
      setProviderModel: (modelProvider: string, modelId: string) => {
        setProviderModelCalls.push([modelProvider, modelId]);
        return Promise.resolve({});
      },
    } as unknown as AgentSession;
    const fakeClient = {
      provider: "mock",
      capabilities: {},
      createSession: () => Promise.resolve(fakeSession),
      resumeSession: () => Promise.reject(new Error("must not resume — this draft never spawned")),
      listModels: () => Promise.resolve([]),
      isAvailable: () => true,
    } as unknown as AgentClient;

    const service = new AgentService({
      manager,
      resolveClient: () => fakeClient,
      broadcast: () => {},
      streams: noStreams(),
      now: () => NOW,
    });

    // Deferred draft: created with a pinned model but no `initialPrompt`, so no process spawns.
    const calls = agentCalls(service);
    const created = await calls.create({
      requestId: "req-draft",
      config: {
        provider: "mock",
        cwd: "/work",
        model: "picked-model",
        modelProvider: "anthropic",
      },
    });
    const { agentId } = created.payload;
    expect(manager.get(agentId)?.session).toBeNull();

    await calls.sendSettled({ agentId, prompt: "go" });

    // `createSession` (not `resumeSession`) was used for the first spawn, and the pinned model
    // was replayed onto it — neither `createSession` nor `resumeSession` consult
    // `AgentSessionConfig.model` themselves (Pi resolves its own default at spawn regardless).
    expect(setProviderModelCalls).toEqual([["anthropic", "picked-model"]]);
  });
  it("re-applies the persisted system prompt when resuming a spawned agent", async () => {
    const { manager } = makeSetup();
    const resumeOverrides: unknown[] = [];
    const fakeSession = {
      provider: "mock",
      id: "fake-session",
      capabilities: {},
      subscribe: () => () => {},
      run: () => Promise.resolve(),
      getRuntimeInfo: () => ({ provider: "mock" }),
      describePersistence: () => ({
        provider: "mock",
        sessionId: "fake-session",
        nativeHandle: "mock:fake-session",
      }),
      close: () => Promise.resolve(),
    } as unknown as AgentSession;
    const fakeClient = {
      provider: "mock",
      capabilities: {},
      createSession: () => Promise.resolve(fakeSession),
      resumeSession: (_handle: unknown, overrides: unknown) => {
        resumeOverrides.push(overrides);
        return Promise.resolve(fakeSession);
      },
      listModels: () => Promise.resolve([]),
      isAvailable: () => true,
    } as unknown as AgentClient;
    const deps = { manager, resolveClient: () => fakeClient };
    const service = new AgentService({
      ...deps,
      broadcast: () => {},
      streams: noStreams(),
      now: () => NOW,
    });

    const created = await agentCalls(service).create({
      requestId: "req",
      config: { provider: "mock", cwd: "/work", systemPrompt: "SHOW IMAGES" },
    });
    const { agentId } = created.payload;
    await spawnOrResumeSession(deps, agentId); // first spawn persists the handle
    await spawnOrResumeSession(deps, agentId); // e.g. after a daemon restart

    expect(resumeOverrides).toEqual([{ cwd: "/work", systemPrompt: "SHOW IMAGES" }]);
  });
  it("replays the pinned thinking level strictly AFTER the model on first spawn, and not at all when absent (sprint-070)", async () => {
    const { manager } = makeSetup();
    const calls: string[] = [];
    const fakeSession = {
      provider: "mock",
      id: "fake-session",
      capabilities: {},
      subscribe: () => () => {},
      run: () => Promise.resolve(),
      getRuntimeInfo: () => ({ provider: "mock", model: "picked-model" }),
      describePersistence: () => ({
        provider: "mock",
        sessionId: "fake-session",
        nativeHandle: "mock:fake-session",
      }),
      close: () => Promise.resolve(),
      setProviderModel: () => {
        calls.push("set_model");
        return Promise.resolve({});
      },
      setThinkingOption: (id: string) => {
        calls.push(`set_thinking:${id}`);
        return Promise.resolve();
      },
    } as unknown as AgentSession;
    const fakeClient = {
      provider: "mock",
      capabilities: {},
      createSession: () => Promise.resolve(fakeSession),
      resumeSession: () => Promise.reject(new Error("must not resume")),
      listModels: () => Promise.resolve([]),
      isAvailable: () => true,
    } as unknown as AgentClient;
    const service = new AgentService({
      manager,
      resolveClient: () => fakeClient,
      broadcast: () => {},
      streams: noStreams(),
      now: () => NOW,
    });

    const rpc = agentCalls(service);
    const created = await rpc.create({
      requestId: "req-draft",
      config: {
        provider: "mock",
        cwd: "/work",
        model: "picked-model",
        modelProvider: "anthropic",
        thinkingOptionId: "high",
      },
    });
    const { agentId } = created.payload;

    await rpc.sendSettled({ agentId, prompt: "go" });

    // Model replay first, thinking second — Pi clamps thinking against the model.
    expect(calls).toEqual(["set_model", "set_thinking:high"]);
  });

  it("skips the thinking replay entirely when the record has no pinned level (never clobbers Pi's default)", async () => {
    const { manager } = makeSetup();
    const calls: string[] = [];
    const fakeSession = {
      provider: "mock",
      id: "fake-session",
      capabilities: {},
      subscribe: () => () => {},
      run: () => Promise.resolve(),
      getRuntimeInfo: () => ({ provider: "mock" }),
      describePersistence: () => ({
        provider: "mock",
        sessionId: "fake-session",
        nativeHandle: "mock:fake-session",
      }),
      close: () => Promise.resolve(),
      setProviderModel: () => {
        calls.push("set_model");
        return Promise.resolve({});
      },
      setThinkingOption: () => {
        calls.push("set_thinking");
        return Promise.resolve();
      },
    } as unknown as AgentSession;
    const fakeClient = {
      provider: "mock",
      capabilities: {},
      createSession: () => Promise.resolve(fakeSession),
      resumeSession: () => Promise.reject(new Error("must not resume")),
      listModels: () => Promise.resolve([]),
      isAvailable: () => true,
    } as unknown as AgentClient;
    const service = new AgentService({
      manager,
      resolveClient: () => fakeClient,
      broadcast: () => {},
      streams: noStreams(),
      now: () => NOW,
    });

    const rpc = agentCalls(service);
    const created = await rpc.create({
      requestId: "req-draft",
      config: { provider: "mock", cwd: "/work", model: "m", modelProvider: "anthropic" },
    });
    const { agentId } = created.payload;

    await rpc.sendSettled({ agentId, prompt: "go" });

    expect(calls).toEqual(["set_model"]);
  });
});

describe("steer / follow-up", () => {
  it("delivers a steer message to the live session and reports ok", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const managed = manager.get(agentId)!;
    const events: unknown[] = [];
    managed.session!.subscribe((e) => events.push(e));

    const result = (await ops.handleSteer(
      { agentId, message: "focus on error handling" },
      "steer",
    )) as Record<string, unknown>;

    expect(result.type).toBe("steer_agent_response");
    expect(result.ok).toBe(true);
    // Mock provider emits a queue_update reflecting the pending steering queue.
    expect(events).toContainEqual({
      kind: "queue_update",
      steering: ["focus on error handling"],
      followUp: [],
    });
  });

  it("delivers a follow-up message onto the follow-up queue", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    const managed = manager.get(agentId)!;
    const events: unknown[] = [];
    managed.session!.subscribe((e) => events.push(e));

    const result = (await ops.handleSteer(
      { agentId, message: "then summarize" },
      "followUp",
    )) as Record<string, unknown>;

    expect(result.type).toBe("follow_up_agent_response");
    expect(result.ok).toBe(true);
    expect(events).toContainEqual({
      kind: "queue_update",
      steering: [],
      followUp: ["then summarize"],
    });
  });

  it("broadcasts the injected text as a user_message timeline row", async () => {
    const { service, ops, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    const before = broadcasts.length;

    await ops.handleSteer({ agentId, message: "steered text" }, "steer");

    const streamed = broadcasts.slice(before).find((m) => {
      const rec = m as { type?: string; message?: { type?: string; event?: { kind?: string } } };
      return rec.type === "session" && rec.message?.event?.kind === "user_message";
    }) as { message: { event: { text?: string } } } | undefined;
    expect(streamed).toBeDefined();
    expect(streamed!.message.event.text).toBe("steered text");
  });

  it("returns ok: false when the agent has no live session", async () => {
    const { service, ops, manager } = makeSetup();
    const agentId = await createAgent(service, "first");
    manager.get(agentId)!.session = null;
    const result = (await ops.handleSteer({ agentId, message: "x" }, "steer")) as Record<
      string,
      unknown
    >;
    expect(result.ok).toBe(false);
  });

  it("returns ok: false for an unknown agent", async () => {
    const { ops } = makeSetup();
    const result = (await ops.handleSteer({ agentId: "nope", message: "x" }, "steer")) as Record<
      string,
      unknown
    >;
    expect(result.ok).toBe(false);
  });
});

/** An `agent_stream` frame as the clients receive it, as far as these tests read it. */
interface StreamFrame {
  message?: { type?: string; event?: { kind?: string } };
}

/** The `agent_stream` events the clients were sent from `from` on, in order. */
function sentFrames(broadcasts: unknown[], from = 0): Record<string, unknown>[] {
  return broadcasts.slice(from).flatMap((m) => {
    const frame: StreamFrame = m as StreamFrame; // the sink holds parsed frames of every type
    return frame.message?.type === "agent_stream" && frame.message.event
      ? [frame.message.event as Record<string, unknown>]
      : [];
  });
}

/** The `agent_stream` events of one kind the clients were sent, in order. */
function sentEvents(broadcasts: unknown[], kind: string): Record<string, unknown>[] {
  return sentFrames(broadcasts).filter((event) => event.kind === kind);
}

/** What Pi does on its own: the session emits `event` as if its process had. */
function piEmits(session: AgentSession | null | undefined, event: AgentStreamEvent): void {
  // `MockAgentSession.emit` is private: the test plays Pi's side of the process.
  const pi = session as unknown as { emit(event: AgentStreamEvent): void };
  pi.emit(event);
}

describe("the queue copy", () => {
  it("names a steer by its message id in the one queue_update the clients get", async () => {
    const { service, ops, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");

    await ops.handleSteer({ agentId, message: "focus", clientMessageId: "m1" }, "steer");

    expect(sentEvents(broadcasts, "queue_update")).toEqual([
      {
        kind: "queue_update",
        steering: ["focus"],
        followUp: [],
        steeringIds: ["m1"],
        followUpIds: [],
      },
    ]);
  });

  it("names a follow-up in followUpIds", async () => {
    const { service, ops, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");

    await ops.handleSteer({ agentId, message: "then", clientMessageId: "f1" }, "followUp");

    expect(sentEvents(broadcasts, "queue_update").at(-1)).toMatchObject({
      followUp: ["then"],
      steeringIds: [],
      followUpIds: ["f1"],
    });
  });

  it("gives two identical steers two ids, and the second keeps its id when Pi delivers the first", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    await ops.handleSteer({ agentId, message: "same", clientMessageId: "m1" }, "steer");
    await ops.handleSteer({ agentId, message: "same", clientMessageId: "m2" }, "steer");
    expect(sentEvents(broadcasts, "queue_update").at(-1)).toMatchObject({
      steering: ["same", "same"],
      steeringIds: ["m1", "m2"],
    });

    piEmits(manager.get(agentId)!.session, {
      kind: "queue_update",
      steering: ["same"],
      followUp: [],
    });
    await service.recorded(agentId);

    expect(sentEvents(broadcasts, "queue_update").at(-1)).toMatchObject({
      steering: ["same"],
      steeringIds: ["m2"],
    });
  });

  it("gives a string an extension queued null", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    await ops.handleSteer({ agentId, message: "mine", clientMessageId: "m1" }, "steer");

    piEmits(manager.get(agentId)!.session, {
      kind: "queue_update",
      steering: ["from an extension", "mine"],
      followUp: [],
    });
    await service.recorded(agentId);

    expect(sentEvents(broadcasts, "queue_update").at(-1)).toMatchObject({
      steeringIds: [null, "m1"],
    });
  });

  it("leaves no row for a steer Pi handled: the row is retracted and nothing is queued", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    const before = broadcasts.length;

    const result = (await ops.handleSteer(
      { agentId, message: "#handled stop that", clientMessageId: "m1" },
      "steer",
    )) as Record<string, unknown>;

    expect(result.ok).toBe(true);
    const kinds = sentFrames(broadcasts, before).map((event) => event.kind);
    expect(kinds).toEqual(["user_message", "user_message_retracted"]);
    expect(sentEvents(broadcasts, "user_message_retracted")).toEqual([
      { kind: "user_message_retracted", messageId: "m1" },
    ]);
    // Stored like any row, so a late page fetch replays it.
    const stored = manager.timelines.get(agentId)!.allRows();
    expect(stored.at(-1)?.event).toEqual({ kind: "user_message_retracted", messageId: "m1" });
    expect(sentEvents(broadcasts, "queue_update")).toEqual([]);
    expect(manager.queues.holds(agentId)).toBe(false);
  });

  it("keeps a refused steer as today: the request fails, its row stays, nothing is queued", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    manager.get(agentId)!.session!.steer = () => Promise.reject(new Error("refused"));

    await expect(
      ops.handleSteer({ agentId, message: "/ext-command", clientMessageId: "m1" }, "steer"),
    ).rejects.toThrow("refused");

    expect(sentEvents(broadcasts, "user_message").at(-1)).toMatchObject({ messageId: "m1" });
    expect(sentEvents(broadcasts, "user_message_retracted")).toEqual([]);
    expect(manager.queues.holds(agentId)).toBe(false);
  });

  it("empties the queue for the clients when the session goes", async () => {
    const { service, ops, manager, broadcasts } = makeSetup();
    const agentId = await createAgent(service, "first");
    await ops.handleSteer({ agentId, message: "mine", clientMessageId: "m1" }, "steer");
    expect(manager.queues.holds(agentId)).toBe(true);

    await manager.closeIdleSession(agentId);

    expect(manager.queues.holds(agentId)).toBe(false);
    await vi.waitFor(() =>
      expect(sentEvents(broadcasts, "queue_update").at(-1)).toEqual({
        kind: "queue_update",
        steering: [],
        followUp: [],
        steeringIds: [],
        followUpIds: [],
      }),
    );
  });
});
