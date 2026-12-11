import { AGENT_STREAM_SUBSCRIPTIONS_MAX, sessionMessageSchema } from "@av-pi-studio/protocol";
import type { WebSocket } from "ws";
import { describe, expect, it } from "vitest";

import { agentCalls } from "../test-support/answer-then-run.js";
import { HandlerRegistry, type RpcHandlerContext } from "../ws/router.js";
import { Session } from "../ws/session.js";
import { SessionSubscriptions } from "../ws/session-subscriptions.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, appendStreamEvent } from "./agent-service.js";
import { registerAgentStreamHandlers } from "./agent-stream-rpc.js";
import { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import { MockAgentClient, type MockAgentSession } from "./providers/mock/mock-provider.js";
import { SessionOperationsService } from "./session-operations.js";
import type { AgentRecord } from "../persistence/entity-schemas.js";
import { TIMELINE_IDLE_EVICT_MS } from "./timeline-registry.js";
import type { TimelineRow } from "./timeline-store.js";

/**
 * `agent_stream_subscribe_request` / `agent_stream_unsubscribe_request` (features/daemon-performance.md
 * § B2): the answer (a page, `unchanged` or a refusal) and the registration are one step, so the
 * answer plus the frames after it hold every recorded row exactly once.
 */

const NOW = "2026-06-11T12:00:00.000Z";

type Message = Record<string, unknown>;

interface Client {
  session: Session;
  /** The session messages received, in order. */
  received: Message[];
}

function client(id: string): Client {
  const received: Message[] = [];
  const socket = {
    send: (text: string) => {
      const envelope = JSON.parse(text) as { message: Message };
      received.push(envelope.message);
    },
  } as unknown as WebSocket;
  return {
    session: new Session({ id, clientId: id, clientType: "cli", capabilities: {}, socket }),
    received,
  };
}

function rig() {
  const sessions = new SessionSubscriptions();
  const streams = new AgentStreamSubscriptions(sessions);
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([]),
    deleteAgent: () => Promise.resolve(true),
    now: () => NOW,
  });
  const mock = new MockAgentClient({ turnDelayMs: 0 });
  const service = new AgentService({
    manager,
    resolveClient: () => mock,
    broadcast: () => {},
    streams,
    now: () => NOW,
  });
  const registry = new HandlerRegistry();
  registerAgentStreamHandlers(registry, {
    manager,
    resolveClient: () => mock,
    streams,
    now: () => NOW,
  });
  const calls = agentCalls(service);
  const createAgent = async (prompt?: string): Promise<string> => {
    const create = prompt === undefined ? calls.create : calls.createSettled;
    const answer = await create({
      requestId: "r",
      config: { provider: "mock", cwd: "/w" },
      ...(prompt !== undefined ? { initialPrompt: prompt } : {}),
    });
    return answer.payload.agentId;
  };
  const call = async (
    c: Client,
    type: string,
    message: Message,
  ): Promise<{ returned: unknown; answers: Message[] }> => {
    const before = c.received.length;
    const ctx: RpcHandlerContext = {
      session: c.session,
      message: { type, requestId: "req", ...message },
      requestId: "req",
      afterReply: () => {},
    };
    const returned = await registry.get(type)!(ctx);
    return { returned, answers: c.received.slice(before) };
  };
  /** The one answer of a subscribe, which the handler puts on the wire itself. */
  const subscribe = async (c: Client, message: Message): Promise<Message> => {
    const { returned, answers } = await call(c, "agent_stream_subscribe_request", message);
    // A refusal is returned for the router to send; an accepted subscribe was sent in the handler.
    const answer = returned === undefined ? answers[0] : (returned as Message);
    return answer!;
  };
  const ops = new SessionOperationsService({
    manager,
    resolveClient: () => mock,
    service,
    broadcast: () => {},
    streams,
    now: () => NOW,
  });
  return { streams, manager, service, calls, ops, createAgent, call, subscribe };
}

describe("agent_stream_subscribe_request", () => {
  it("answers an empty page with a real timelineId for a draft with no history", async () => {
    const { createAgent, subscribe, manager } = rig();
    const agentId = await createAgent();
    const a = client("a");

    const answer = await subscribe(a, { agentId, limit: 50 });

    expect(sessionMessageSchema.safeParse(answer).success).toBe(true);
    expect(answer).toMatchObject({
      type: "agent_stream_subscribe_response",
      requestId: "req",
      ok: true,
      agentId,
      items: [],
      seqEnd: null,
      hasOlder: false,
    });
    expect(answer.timelineId).toBe(manager.timelines.get(agentId)!.id);
    expect(answer.timelineId).not.toBe("");
  });

  it("answers the newest `limit` items with hasOlder, and no row for limit 0", async () => {
    const { createAgent, subscribe, manager } = rig();
    const agentId = await createAgent("hello");
    const store = manager.timelines.get(agentId)!;
    const total = store.page({ direction: "before", limit: 500 }).items.length;
    expect(total).toBeGreaterThan(2);

    const tail = await subscribe(client("a"), { agentId, limit: 2 });
    expect(sessionMessageSchema.safeParse(tail).success).toBe(true);
    expect((tail.items as unknown[]).length).toBe(2);
    expect(tail.hasOlder).toBe(true);
    expect(tail.seqEnd).toBe(store.lastSeq());

    const all = await subscribe(client("b"), { agentId, limit: 500 });
    expect((all.items as unknown[]).length).toBe(total);
    expect(all.hasOlder).toBe(false);

    const none = await subscribe(client("c"), { agentId });
    expect(none.items).toEqual([]);
    expect(none.seqEnd).toBe(store.lastSeq());
    // The page of no row starts after the last row, so a `before` fetch from it reads the tail.
    expect(none.seqStart).toBe((store.lastSeq() as number) + 1);
    expect(none.hasOlder).toBe(true);
  });

  it("answers `unchanged`, with no items, only for the timeline's own id and last sequence number", async () => {
    const { createAgent, subscribe, manager } = rig();
    const agentId = await createAgent("hello");
    const store = manager.timelines.get(agentId)!;
    const known = { timelineId: store.id, seqEnd: store.lastSeq() };

    const unchanged = await subscribe(client("a"), { agentId, limit: 50, known });
    expect(sessionMessageSchema.safeParse(unchanged).success).toBe(true);
    expect(unchanged).toMatchObject({ ok: true, unchanged: true, timelineId: store.id });
    expect(unchanged).not.toHaveProperty("items");
    expect(unchanged.seqEnd).toBe(store.lastSeq());

    const behind = await subscribe(client("b"), {
      agentId,
      limit: 50,
      known: { ...known, seqEnd: (known.seqEnd as number) - 1 },
    });
    expect(behind).not.toHaveProperty("unchanged");
    expect((behind.items as unknown[]).length).toBeGreaterThan(0);

    const otherTimeline = await subscribe(client("c"), {
      agentId,
      limit: 50,
      known: { timelineId: "another", seqEnd: known.seqEnd },
    });
    expect(otherTimeline).not.toHaveProperty("unchanged");
    expect(otherTimeline.timelineId).toBe(store.id);

    store.replaceRows(store.allRows());
    const renumbered = await subscribe(client("d"), { agentId, limit: 50, known });
    expect(renumbered).not.toHaveProperty("unchanged");
    expect(renumbered.timelineId).not.toBe(known.timelineId);
  });

  it("refuses an unknown or archived agent as not_found and registers nothing", async () => {
    const { createAgent, subscribe, manager, streams } = rig();
    const agentId = await createAgent("hello");
    const a = client("a");

    const unknown = await subscribe(a, { agentId: "nope", limit: 10 });
    expect(unknown).toEqual({
      type: "agent_stream_subscribe_response",
      ok: false,
      error: "not_found",
    });
    expect(sessionMessageSchema.safeParse(unknown).success).toBe(true);

    await manager.archiveAgent(agentId);
    const archived = await subscribe(a, { agentId });
    expect(archived).toMatchObject({ ok: false, error: "not_found" });
    expect(streams.count("nope")).toBe(0);
    expect(streams.count(agentId)).toBe(0);
  });

  it("refuses the subscription beyond the cap, but still refreshes one it holds", async () => {
    const { createAgent, subscribe, streams } = rig();
    const agentId = await createAgent();
    const a = client("a");
    for (let i = 0; i < AGENT_STREAM_SUBSCRIPTIONS_MAX; i++) streams.subscribe(a.session, `x${i}`);

    const refused = await subscribe(a, { agentId });
    expect(refused).toMatchObject({ ok: false, error: "too_many_subscriptions" });
    expect(sessionMessageSchema.safeParse(refused).success).toBe(true);
    expect(streams.count(agentId)).toBe(0);

    streams.unsubscribe(a.session, "x0");
    expect(await subscribe(a, { agentId })).toMatchObject({ ok: true });
    expect(streams.count(agentId)).toBe(1);
  });

  it("is a refresh when repeated: it answers again and leaves one subscription", async () => {
    const { createAgent, subscribe, streams, manager } = rig();
    const agentId = await createAgent();
    const a = client("a");

    await subscribe(a, { agentId });
    await subscribe(a, { agentId });
    expect(streams.count(agentId)).toBe(1);

    appendStreamEvent(agentId, manager.timelines.get(agentId)!, { kind: "turn_started" }, streams);
    expect(a.received.filter((m) => m.type === "agent_stream")).toHaveLength(1);
  });

  it("puts the answer on the wire before any frame, and every later row arrives as a frame", async () => {
    const { createAgent, call, manager, streams } = rig();
    const agentId = await createAgent("hello");
    const store = manager.timelines.get(agentId)!;
    const a = client("a");

    const { returned, answers } = await call(a, "agent_stream_subscribe_request", {
      agentId,
      limit: 100,
    });

    // The handler already sent the answer: nothing is left for the router to send, and a row
    // recorded right after lands behind it.
    expect(returned).toBeUndefined();
    expect(answers).toHaveLength(1);
    const answer = answers[0]!;
    expect(answer.seqEnd).toBe(store.lastSeq());
    appendStreamEvent(agentId, store, { kind: "turn_started" }, streams);
    expect(a.received.map((m) => m.type)).toEqual([
      "agent_stream_subscribe_response",
      "agent_stream",
    ]);
    expect(a.received[1]!.seq as number).toBe((answer.seqEnd as number) + 1);
  });

  it("tells a connection that joins while messages are queued the queue, ids included, right after the answer", async () => {
    const { createAgent, subscribe, ops } = rig();
    const agentId = await createAgent("hello");
    await ops.handleSteer({ agentId, message: "mine", clientMessageId: "m1" }, "steer");
    const late = client("late");

    await subscribe(late, { agentId, limit: 50 });

    expect(late.received.map((m) => m.type)).toEqual([
      "agent_stream_subscribe_response",
      "agent_stream",
    ]);
    const frame = late.received[1]!;
    expect(frame.agentId).toBe(agentId);
    expect(frame.seq).toBeUndefined();
    expect(frame.event).toEqual({
      kind: "queue_update",
      steering: ["mine"],
      followUp: [],
      steeringIds: ["m1"],
      followUpIds: [],
    });
  });

  it("sends the queue only to the connection that subscribed", async () => {
    const { createAgent, subscribe, ops } = rig();
    const agentId = await createAgent("hello");
    const early = client("early");
    await subscribe(early, { agentId, limit: 50 });
    await ops.handleSteer({ agentId, message: "mine", clientMessageId: "m1" }, "steer");
    const seen = early.received.length;

    await subscribe(client("late"), { agentId, limit: 50 });

    expect(early.received).toHaveLength(seen);
  });

  it("sends no queue_update when the queue is empty, or once Pi has emptied it", async () => {
    const { createAgent, subscribe, ops, manager, service } = rig();
    const agentId = await createAgent("hello");
    const first = client("first");
    await subscribe(first, { agentId, limit: 50 });
    expect(first.received.map((m) => m.type)).toEqual(["agent_stream_subscribe_response"]);

    await ops.handleSteer({ agentId, message: "mine", clientMessageId: "m1" }, "steer");
    // Pi delivered it: the queue is empty again.
    const session = manager.get(agentId)!.session as MockAgentSession;
    await session.clearQueue();
    await service.recorded(agentId);

    const second = client("second");
    await subscribe(second, { agentId, limit: 50 });
    expect(second.received.map((m) => m.type)).toEqual(["agent_stream_subscribe_response"]);
  });

  it("rejects a request that breaks the protocol schema", async () => {
    const { createAgent, call } = rig();
    const agentId = await createAgent();
    const a = client("a");
    await expect(
      call(a, "agent_stream_subscribe_request", { agentId, limit: 501 }),
    ).rejects.toThrow(/invalid agent_stream_subscribe_request/);
    await expect(call(a, "agent_stream_subscribe_request", {})).rejects.toThrow();
  });
});

describe("agent_stream_subscribe_request while the history is being read", () => {
  const HISTORY: TimelineRow[] = [
    { epoch: 1, seq: 0, seqEnd: 0, timestamp: NOW, event: { kind: "user_message", text: "old" } },
    { epoch: 1, seq: 1, seqEnd: 1, timestamp: NOW, event: { kind: "turn_started" } },
    { epoch: 1, seq: 2, seqEnd: 2, timestamp: NOW, event: { kind: "turn_completed" } },
  ];

  /** A recovered agent (no store, no session) whose history read finishes when the test says so. */
  async function recovered() {
    const gate = Promise.withResolvers<void>();
    class SlowClient extends MockAgentClient {
      async hydrateTimeline(): Promise<TimelineRow[]> {
        await gate.promise;
        return HISTORY;
      }
    }
    const record: AgentRecord = {
      id: "old-agent",
      provider: "mock",
      cwd: "/w",
      createdAt: NOW,
      updatedAt: NOW,
      labels: {},
      lastStatus: "idle",
      persistence: { provider: "mock", sessionId: "s1", nativeHandle: "/fake/session.jsonl" },
    };
    const manager = new AgentManager({
      home: "/unused",
      saveAgent: () => Promise.resolve(),
      loadAllAgents: () => Promise.resolve([record]),
      deleteAgent: () => Promise.resolve(true),
      now: () => NOW,
    });
    await manager.recover();
    const streams = new AgentStreamSubscriptions(new SessionSubscriptions());
    const slow = new SlowClient({ turnDelayMs: 0 });
    const registry = new HandlerRegistry();
    registerAgentStreamHandlers(registry, {
      manager,
      resolveClient: () => slow,
      streams,
      now: () => NOW,
    });
    const subscribe = (c: Client, known?: Message): Promise<unknown> =>
      registry.get("agent_stream_subscribe_request")!({
        session: c.session,
        message: {
          type: "agent_stream_subscribe_request",
          requestId: "req",
          agentId: record.id,
          limit: 50,
          ...(known ? { known } : {}),
        },
        requestId: "req",
        afterReply: () => {},
      });
    return { manager, streams, gate, subscribe, agentId: record.id };
  }

  it("answers with the history once it is read, and registers in the same step", async () => {
    const { subscribe, gate, streams, agentId } = await recovered();
    const a = client("a");

    const pending = subscribe(a);
    expect(a.received).toEqual([]);
    expect(streams.count(agentId)).toBe(0);
    gate.resolve();
    await pending;

    expect(a.received).toHaveLength(1);
    expect(a.received[0]).toMatchObject({ ok: true, seqEnd: 2, hasOlder: false });
    expect(streams.count(agentId)).toBe(1);
  });

  it("refuses with not_found, and registers nothing, when the agent was archived meanwhile", async () => {
    const { subscribe, gate, streams, manager, agentId } = await recovered();
    const a = client("a");

    const pending = subscribe(a);
    await manager.archiveAgent(agentId);
    gate.resolve();

    expect(await pending).toMatchObject({ ok: false, error: "not_found" });
    expect(a.received).toEqual([]);
    expect(streams.count(agentId)).toBe(0);
  });

  it("after an idle eviction, a client that holds the old timelineId gets a page, not `unchanged`", async () => {
    const { subscribe, gate, streams, manager, agentId } = await recovered();
    gate.resolve();
    const a = client("a");
    await subscribe(a);
    const first = a.received[0]!;
    expect(first.ok).toBe(true);
    streams.unsubscribe(a.session, agentId);

    // The same store answers `unchanged` for what the client holds...
    const known = { timelineId: first.timelineId, seqEnd: first.seqEnd };
    await subscribe(a, known);
    expect(a.received[1]).toMatchObject({ unchanged: true, timelineId: first.timelineId });
    streams.unsubscribe(a.session, agentId);

    // ...until the store is evicted after ten idle minutes and rebuilt under a new id.
    expect(manager.timelines.evictIdle(() => false, Date.now() + TIMELINE_IDLE_EVICT_MS)).toEqual([
      agentId,
    ]);
    await subscribe(a, known);

    const answer = a.received[2]!;
    expect(answer.unchanged).toBeUndefined();
    expect(answer.timelineId).not.toBe(first.timelineId);
    expect((answer.items as unknown[]).length).toBeGreaterThan(0);
    expect(answer.seqEnd).toBe(first.seqEnd);
  });

  it("registers nothing for a session that closed meanwhile", async () => {
    const { subscribe, gate, streams, agentId } = await recovered();
    const a = client("a");
    (a.session as unknown as { socket: { readyState: number } }).socket.readyState = 3;

    const pending = subscribe(a);
    gate.resolve();
    await pending;

    expect(a.received).toEqual([]);
    expect(streams.count(agentId)).toBe(0);
  });
});

describe("agent_stream_unsubscribe_request", () => {
  it("stops the frames, and answers ok when there was no subscription", async () => {
    const { createAgent, subscribe, call, manager, streams } = rig();
    const agentId = await createAgent();
    const a = client("a");
    await subscribe(a, { agentId });

    const first = await call(a, "agent_stream_unsubscribe_request", { agentId });
    expect(first.returned).toEqual({ type: "agent_stream_unsubscribe_response", ok: true });
    expect(sessionMessageSchema.safeParse(first.returned).success).toBe(true);
    const again = await call(a, "agent_stream_unsubscribe_request", { agentId });
    expect(again.returned).toEqual({ type: "agent_stream_unsubscribe_response", ok: true });

    const before = a.received.length;
    appendStreamEvent(agentId, manager.timelines.get(agentId)!, { kind: "turn_started" }, streams);
    expect(a.received).toHaveLength(before);
  });
});
