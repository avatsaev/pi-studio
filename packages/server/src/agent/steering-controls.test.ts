import type { AgentStreamEvent, ImageAttachment } from "@av-pi-studio/protocol";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { agentCalls, type AgentCalls } from "../test-support/answer-then-run.js";
import { watchAllStreams } from "../test-support/stream-sink.js";
import { HandlerRegistry } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService } from "./agent-service.js";
import type { AgentSession } from "./provider-contract.js";
import { MockAgentClient } from "./providers/mock/mock-provider.js";
import { SessionOperationsService } from "./session-operations.js";
import { FORCE_CANCEL_TIMEOUT_MS, registerSteeringControlHandlers } from "./steering-controls.js";

const NOW = "2026-06-11T12:00:00.000Z";
/** A mock turn ends this long after it starts: far past anything a test advances unless it means to. */
const TURN_MS = 600_000;
const PICTURE: ImageAttachment[] = [{ mimeType: "image/png", data: "AAAA" }];

// The handlers never touch the connection that sent the request.
const noConnection = {} as Session;

interface Rig {
  manager: AgentManager;
  service: AgentService;
  ops: SessionOperationsService;
  calls: AgentCalls;
  broadcasts: unknown[];
  registry: HandlerRegistry;
  warn: Mock;
  /** What a force does to cancel the turn; a test replaces it. */
  interrupt: (agentId: string) => Promise<unknown>;
}

function makeRig(): Rig {
  const broadcasts: unknown[] = [];
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  const client = new MockAgentClient({ turnDelayMs: TURN_MS });
  const streams = watchAllStreams((m) => broadcasts.push(m));
  const deps = {
    manager,
    resolveClient: () => client,
    broadcast: (_: unknown, m: unknown) => broadcasts.push(m),
    streams,
    now: () => NOW,
  };
  const service = new AgentService(deps);
  const ops = new SessionOperationsService({ ...deps, service });
  const registry = new HandlerRegistry();
  const warn = vi.fn();
  const rig: Rig = {
    manager,
    service,
    ops,
    calls: agentCalls(service),
    broadcasts,
    registry,
    warn,
    interrupt: (agentId) => ops.handleInterrupt({ agentId }, () => []),
  };
  registerSteeringControlHandlers(
    registry,
    { manager, service, streams, interrupt: (id) => rig.interrupt(id), logger: { warn } },
    () => [],
  );
  return rig;
}

/** An agent with a turn running (it ends only when the test advances the clock by `TURN_MS`). */
async function runningAgent(rig: Rig): Promise<string> {
  const agentId = await idleAgent(rig);
  await rig.calls.send({ agentId, prompt: "first" });
  await vi.advanceTimersByTimeAsync(1);
  return agentId;
}

/** An agent whose first turn has ended. */
async function idleAgent(rig: Rig): Promise<string> {
  const created = await rig.calls.create({
    requestId: "r0",
    config: { provider: "mock", cwd: "/work" },
  });
  return created.payload.agentId;
}

async function settledAgent(rig: Rig): Promise<string> {
  const agentId = await runningAgent(rig);
  await vi.advanceTimersByTimeAsync(TURN_MS);
  await rig.service.turnSettled(agentId);
  return agentId;
}

function sessionOf(rig: Rig, agentId: string): AgentSession {
  const session = rig.manager.get(agentId)?.session;
  if (!session) throw new Error("the agent has no session");
  return session;
}

function steer(
  rig: Rig,
  agentId: string,
  messageId: string,
  message: string,
  images?: ImageAttachment[],
  kind: "steer" | "followUp" = "steer",
): Promise<unknown> {
  return rig.ops.handleSteer({ agentId, message, clientMessageId: messageId, images }, kind);
}

function call(rig: Rig, type: string, message: Record<string, unknown>): Promise<unknown> {
  const handler = rig.registry.get(type);
  if (!handler) throw new Error(`no handler for ${type}`);
  return Promise.resolve(
    handler({
      session: noConnection,
      message: { type, requestId: "r1", ...message },
      afterReply: () => {},
    }),
  );
}

interface StreamFrame {
  message?: { type?: string; event?: Record<string, unknown> };
}

/** The `agent_stream` events the clients were sent from `from` on, in order. */
function sent(broadcasts: unknown[], from = 0): Record<string, unknown>[] {
  return broadcasts.slice(from).flatMap((m) => {
    const frame: StreamFrame = m as StreamFrame; // the sink holds parsed frames of every type
    return frame.message?.type === "agent_stream" && frame.message.event
      ? [frame.message.event]
      : [];
  });
}

function ofKind(events: Record<string, unknown>[], kind: string): Record<string, unknown>[] {
  return events.filter((event) => event.kind === kind);
}

function queueUpdate(
  steering: string[],
  steeringIds: string[],
  followUp: string[] = [],
  followUpIds: string[] = [],
): Record<string, unknown> {
  return { kind: "queue_update", steering, followUp, steeringIds, followUpIds };
}

/** What Pi does on its own: the session emits `event` as if its process had. */
function piEmits(session: AgentSession, event: AgentStreamEvent): void {
  // `MockAgentSession.emit` is private: the test plays Pi's side of the process.
  const pi = session as unknown as { emit(event: AgentStreamEvent): void };
  pi.emit(event);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("steer_retract_request", () => {
  it("takes the middle of three back: its text and images answer, the others are put back in order with their ids", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two", PICTURE);
    await steer(rig, agentId, "c", "three", PICTURE);
    const putBack = vi.spyOn(sessionOf(rig, agentId), "steer");
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_retract_request", { agentId, messageId: "b" });

    expect(answer).toEqual({
      type: "steer_retract_response",
      agentId,
      ok: true,
      text: "two",
      images: PICTURE,
    });
    expect(putBack.mock.calls).toEqual([
      ["one", undefined],
      ["three", { images: PICTURE }],
    ]);
    const events = sent(rig.broadcasts, from);
    expect(ofKind(events, "user_message_retracted")).toEqual([
      { kind: "user_message_retracted", messageId: "b" },
    ]);
    // Never an empty queue in between: one update, with the final state.
    expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["one", "three"], ["a", "c"])]);
  });

  it("answers not_queued for a message Pi already delivered, and changes nothing", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two");
    piEmits(sessionOf(rig, agentId), { kind: "queue_update", steering: ["two"], followUp: [] });
    await rig.service.recorded(agentId);
    const clear = vi.spyOn(sessionOf(rig, agentId), "clearQueue");
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_retract_request", { agentId, messageId: "a" });

    expect(answer).toEqual({
      type: "steer_retract_response",
      agentId,
      ok: false,
      reason: "not_queued",
    });
    expect(clear).not.toHaveBeenCalled();
    expect(sent(rig.broadcasts, from)).toEqual([]);
  });

  it("answers not_queued when Pi delivers it while the queue is cleared, and puts the rest back", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two");
    const session = sessionOf(rig, agentId);
    const clear = session.clearQueue!.bind(session);
    session.clearQueue = async () => {
      const lists = await clear();
      return { steering: lists.steering.slice(1), followUp: lists.followUp };
    };
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_retract_request", { agentId, messageId: "a" });

    expect(answer).toEqual({
      type: "steer_retract_response",
      agentId,
      ok: false,
      reason: "not_queued",
    });
    const events = sent(rig.broadcasts, from);
    expect(ofKind(events, "user_message_retracted")).toEqual([]);
    expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["two"], ["b"])]);
  });

  it("puts a follow-up back into the follow-up queue", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "f1", "then", undefined, "followUp");
    await steer(rig, agentId, "f2", "finally", undefined, "followUp");
    const from = rig.broadcasts.length;

    await call(rig, "steer_retract_request", { agentId, messageId: "f1" });

    expect(ofKind(sent(rig.broadcasts, from), "queue_update")).toEqual([
      queueUpdate(["one"], ["a"], ["finally"], ["f2"]),
    ]);
  });

  it("keeps an extension's string in the queue, as text", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await sessionOf(rig, agentId).steer!("from an extension");
    await steer(rig, agentId, "a", "one");
    const putBack = vi.spyOn(sessionOf(rig, agentId), "steer");
    const from = rig.broadcasts.length;

    await call(rig, "steer_retract_request", { agentId, messageId: "a" });

    expect(putBack.mock.calls).toEqual([["from an extension", undefined]]);
    expect(ofKind(sent(rig.broadcasts, from), "queue_update")).toEqual([
      { ...queueUpdate(["from an extension"], []), steeringIds: [null] },
    ]);
  });

  it("logs a put-back Pi refuses, retracts that message's row and keeps the rest queued", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two");
    await steer(rig, agentId, "c", "three");
    const session = sessionOf(rig, agentId);
    const real = session.steer!.bind(session);
    session.steer = (message, options) =>
      message === "three" ? Promise.reject(new Error("refused")) : real(message, options);
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_retract_request", { agentId, messageId: "a" });

    expect(answer).toMatchObject({ ok: true, text: "one" });
    expect(rig.warn).toHaveBeenCalledWith(
      { agentId, queue: "steer", err: "refused" },
      "steering controls: putting a queued message back failed",
    );
    const events = sent(rig.broadcasts, from);
    expect(ofKind(events, "user_message_retracted")).toEqual([
      { kind: "user_message_retracted", messageId: "c" },
      { kind: "user_message_retracted", messageId: "a" },
    ]);
    expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["two"], ["b"])]);
  });

  it("expects the echo of what stays queued, not of what was taken back", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two");
    await call(rig, "steer_retract_request", { agentId, messageId: "a" });
    const from = rig.broadcasts.length;

    // Pi delivers "two" and echoes it: the row is already there. "one" was never delivered: an
    // extension that says the same words adds a row of its own.
    piEmits(sessionOf(rig, agentId), { kind: "user_message", text: "two" });
    piEmits(sessionOf(rig, agentId), { kind: "user_message", text: "one" });
    await rig.service.recorded(agentId);

    expect(ofKind(sent(rig.broadcasts, from), "user_message")).toMatchObject([{ text: "one" }]);
  });

  it("refuses an unknown agent like a send, and a request that is not valid", async () => {
    const rig = makeRig();
    await expect(
      call(rig, "steer_retract_request", { agentId: "nope", messageId: "a" }),
    ).rejects.toThrow("unknown agent: nope");
    await expect(call(rig, "steer_retract_request", { agentId: "nope" })).rejects.toThrow(
      "invalid steer_retract_request",
    );
  });
});

describe("steer_force_request", () => {
  it("cancels the turn, retracts the old row, starts the forced text as a new turn and queues the rest again", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one", PICTURE);
    await steer(rig, agentId, "b", "two");
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_force_request", { agentId, messageId: "a" });

    expect(answer).toEqual({ type: "steer_force_response", agentId, ok: true });
    const events = sent(rig.broadcasts, from);
    const kinds = events.map((event) => event.kind);
    expect(kinds.indexOf("turn_canceled")).toBeGreaterThanOrEqual(0);
    expect(kinds.indexOf("user_message_retracted")).toBeGreaterThan(kinds.indexOf("turn_canceled"));
    expect(kinds.indexOf("user_message")).toBeGreaterThan(kinds.indexOf("user_message_retracted"));
    expect(ofKind(events, "user_message_retracted")).toEqual([
      { kind: "user_message_retracted", messageId: "a" },
    ]);
    const [prompt] = ofKind(events, "user_message");
    expect(prompt).toMatchObject({ text: "one", images: PICTURE });
    expect(prompt?.messageId).not.toBe("a");
    // The others are queued again once the run is accepted: one update, no empty queue.
    expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["two"], ["b"])]);
    expect(kinds.lastIndexOf("queue_update")).toBeGreaterThan(kinds.indexOf("user_message"));
    expect(rig.manager.get(agentId)?.record.lastStatus).toBe("running");
  });

  it("sends from an idle agent with a leftover queue without interrupting", async () => {
    const rig = makeRig();
    const agentId = await settledAgent(rig);
    await steer(rig, agentId, "a", "one");
    await steer(rig, agentId, "b", "two");
    const interrupt = vi.spyOn(rig, "interrupt");

    const answer = await call(rig, "steer_force_request", { agentId, messageId: "a" });

    expect(answer).toMatchObject({ ok: true });
    expect(interrupt).not.toHaveBeenCalled();
    expect(rig.manager.get(agentId)?.record.lastStatus).toBe("running");
    expect(ofKind(sent(rig.broadcasts), "user_message").at(-1)).toMatchObject({ text: "one" });
  });

  it("hands the message back as busy when another client's prompt takes the agent first", async () => {
    const rig = makeRig();
    const agentId = await runningAgent(rig);
    await steer(rig, agentId, "a", "one", PICTURE);
    await steer(rig, agentId, "b", "two");
    const interrupt = rig.interrupt;
    rig.interrupt = async (id) => {
      const canceled = await interrupt(id);
      // The canceled turn lets go of the agent, and another client's prompt is first in line.
      void rig.manager
        .whenUnclaimed(id)
        .then(() => rig.calls.send({ agentId: id, prompt: "other" }));
      return canceled;
    };
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_force_request", { agentId, messageId: "a" });

    expect(answer).toEqual({
      type: "steer_force_response",
      agentId,
      ok: false,
      reason: "busy",
      text: "one",
      images: PICTURE,
    });
    const events = sent(rig.broadcasts, from);
    expect(ofKind(events, "user_message_retracted")).toEqual([
      { kind: "user_message_retracted", messageId: "a" },
    ]);
    expect(ofKind(events, "user_message").map((event) => event.text)).toEqual(["other"]);
    expect(ofKind(events, "queue_update").at(-1)).toEqual(queueUpdate(["two"], ["b"]));
  });

  it("answers compacting while a compaction runs, and changes nothing", async () => {
    const rig = makeRig();
    const agentId = await settledAgent(rig);
    await steer(rig, agentId, "a", "one");
    const clear = vi.spyOn(sessionOf(rig, agentId), "clearQueue");
    const release = rig.manager.claim(agentId, "compaction");
    const from = rig.broadcasts.length;

    const answer = await call(rig, "steer_force_request", { agentId, messageId: "a" });
    release();

    expect(answer).toEqual({
      type: "steer_force_response",
      agentId,
      ok: false,
      reason: "compacting",
    });
    expect(clear).not.toHaveBeenCalled();
    expect(sent(rig.broadcasts, from)).toEqual([]);
  });

  describe("a turn that does not settle", () => {
    /** The force has cancelled nothing: the turn keeps the agent until the clock passes the deadline. */
    async function stalledForce(rig: Rig, agentId: string): Promise<{ pending: Promise<unknown> }> {
      rig.interrupt = () => Promise.resolve();
      const pending = call(rig, "steer_force_request", { agentId, messageId: "a" });
      await vi.advanceTimersByTimeAsync(FORCE_CANCEL_TIMEOUT_MS - 1);
      return { pending };
    }

    it("answers cancel_timeout after 30 s and puts everything back, the forced message first", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await steer(rig, agentId, "a", "one");
      await steer(rig, agentId, "b", "two");
      const from = rig.broadcasts.length;
      const { pending } = await stalledForce(rig, agentId);
      let answered = false;
      void pending.then(() => (answered = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(answered).toBe(false);

      await vi.advanceTimersByTimeAsync(1);

      expect(await pending).toEqual({
        type: "steer_force_response",
        agentId,
        ok: false,
        reason: "cancel_timeout",
      });
      const events = sent(rig.broadcasts, from);
      expect(ofKind(events, "user_message_retracted")).toEqual([]);
      expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["one", "two"], ["a", "b"])]);
    });

    it("lets a steer sent meanwhile wait, and lands it after the put-back", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await steer(rig, agentId, "a", "one");
      await steer(rig, agentId, "b", "two");
      const from = rig.broadcasts.length;
      const { pending } = await stalledForce(rig, agentId);

      const late = steer(rig, agentId, "c", "late");
      await vi.advanceTimersByTimeAsync(0);
      expect(ofKind(sent(rig.broadcasts, from), "user_message")).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      await late;

      const events = sent(rig.broadcasts, from);
      const kinds = events.map((event) => event.kind);
      expect(ofKind(events, "user_message")).toMatchObject([{ messageId: "c", text: "late" }]);
      expect(kinds.indexOf("user_message")).toBeGreaterThan(kinds.indexOf("queue_update"));
      expect(ofKind(events, "queue_update").at(-1)).toEqual(
        queueUpdate(["one", "two", "late"], ["a", "b", "c"]),
      );
    });
  });

  describe("without a messageId", () => {
    it("sends the oldest of three queued messages and queues the other two again in order", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await steer(rig, agentId, "a", "one");
      await steer(rig, agentId, "b", "two");
      await steer(rig, agentId, "c", "three");
      const from = rig.broadcasts.length;

      const answer = await call(rig, "steer_force_request", { agentId });

      expect(answer).toMatchObject({ ok: true });
      const events = sent(rig.broadcasts, from);
      expect(ofKind(events, "user_message")).toMatchObject([{ text: "one" }]);
      expect(ofKind(events, "user_message_retracted")).toEqual([
        { kind: "user_message_retracted", messageId: "a" },
      ]);
      expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["two", "three"], ["b", "c"])]);
    });

    it("sends the next one when the oldest was already delivered", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await steer(rig, agentId, "a", "one");
      await steer(rig, agentId, "b", "two");
      await steer(rig, agentId, "c", "three");
      const session = sessionOf(rig, agentId);
      // Pi delivered "one": it is gone from its lists and from what `clear_queue` returns.
      const clear = session.clearQueue!.bind(session);
      session.clearQueue = async () => {
        const lists = await clear();
        return { steering: lists.steering.slice(1), followUp: lists.followUp };
      };
      piEmits(session, { kind: "queue_update", steering: ["two", "three"], followUp: [] });
      await rig.service.recorded(agentId);
      const from = rig.broadcasts.length;

      await call(rig, "steer_force_request", { agentId });

      const events = sent(rig.broadcasts, from);
      expect(ofKind(events, "user_message")).toMatchObject([{ text: "two" }]);
      expect(ofKind(events, "queue_update")).toEqual([queueUpdate(["three"], ["c"])]);
    });

    it("answers not_queued when the copy is empty, even if Pi holds an extension's string", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await sessionOf(rig, agentId).steer!("from an extension");
      const clear = vi.spyOn(sessionOf(rig, agentId), "clearQueue");

      const answer = await call(rig, "steer_force_request", { agentId });

      expect(answer).toEqual({
        type: "steer_force_response",
        agentId,
        ok: false,
        reason: "not_queued",
      });
      expect(clear).not.toHaveBeenCalled();
    });

    it("puts an extension's string ahead of the copy's entries back instead of sending it", async () => {
      const rig = makeRig();
      const agentId = await runningAgent(rig);
      await sessionOf(rig, agentId).steer!("from an extension");
      await steer(rig, agentId, "a", "one");
      const putBack = vi.spyOn(sessionOf(rig, agentId), "steer");
      const from = rig.broadcasts.length;

      await call(rig, "steer_force_request", { agentId });

      expect(putBack.mock.calls).toEqual([["from an extension", undefined]]);
      const events = sent(rig.broadcasts, from);
      expect(ofKind(events, "user_message")).toMatchObject([{ text: "one" }]);
      expect(ofKind(events, "queue_update")).toEqual([
        { ...queueUpdate(["from an extension"], []), steeringIds: [null] },
      ]);
    });
  });

  it("refuses an unknown agent like a send", async () => {
    const rig = makeRig();
    await expect(call(rig, "steer_force_request", { agentId: "nope" })).rejects.toThrow(
      "unknown agent: nope",
    );
  });
});
