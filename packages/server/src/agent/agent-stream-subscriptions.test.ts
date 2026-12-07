import { AGENT_STREAM_SUBSCRIPTIONS_MAX, type AgentStreamEvent } from "@av-pi-studio/protocol";
import type { WebSocket } from "ws";
import { afterEach, describe, expect, it, vi } from "vitest";

import { agentCalls } from "../test-support/answer-then-run.js";
import { Session } from "../ws/session.js";
import { SessionSubscriptions } from "../ws/session-subscriptions.js";
import { AgentManager } from "./agent-manager.js";
import { AgentService, appendStreamEvent } from "./agent-service.js";
import { AgentStreamSubscriptions } from "./agent-stream-subscriptions.js";
import { MockAgentClient } from "./providers/mock/mock-provider.js";
import { SessionOperationsService } from "./session-operations.js";
import { AgentTimelineStore } from "./timeline-store.js";

/**
 * features/daemon-performance.md § B1, B2: an agent's `agent_stream` frames reach the sessions
 * subscribed to it and nobody else; every other broadcast still reaches every session.
 */

const NOW = "2026-06-11T12:00:00.000Z";

interface Client {
  session: Session;
  /** Every envelope received, parsed, in order. */
  received: Array<Record<string, unknown>>;
}

function client(id: string): Client {
  const received: Client["received"] = [];
  const socket = {
    send: (text: string) => received.push(JSON.parse(text) as Record<string, unknown>),
  } as unknown as WebSocket;
  const session = new Session({ id, clientId: id, clientType: "cli", capabilities: {}, socket });
  return { session, received };
}

const messageOf = (envelope: Record<string, unknown>): Record<string, unknown> =>
  (envelope.message as Record<string, unknown> | undefined) ?? envelope;

const streamKinds = (c: Client, agentId?: string): string[] =>
  c.received
    .map(messageOf)
    .filter((m) => m.type === "agent_stream" && (agentId === undefined || m.agentId === agentId))
    .map((m) => (m.event as AgentStreamEvent).kind);

const updateStatuses = (c: Client): unknown[] =>
  c.received
    .map(messageOf)
    .filter((m) => m.type === "agent_update")
    .map((m) => m.status);

function broadcast(to: Iterable<Session>, message: unknown): void {
  const text = JSON.stringify({ type: "session", message });
  for (const session of to) session.sendText(text);
}

function harness() {
  const sessions = new SessionSubscriptions();
  const streams = new AgentStreamSubscriptions(sessions);
  const a = client("a");
  const b = client("b");
  const everyone = [a.session, b.session];
  const manager = new AgentManager({
    home: "/unused",
    saveAgent: () => Promise.resolve(),
    loadAllAgents: () => Promise.resolve([]),
    now: () => NOW,
  });
  const mock = new MockAgentClient({ turnDelayMs: 0 });
  const service = new AgentService({
    manager,
    resolveClient: () => mock,
    broadcast,
    streams,
    now: () => NOW,
  });
  const ops = new SessionOperationsService({
    manager,
    resolveClient: () => mock,
    service,
    broadcast,
    streams,
    now: () => NOW,
  });
  const calls = agentCalls(service, () => everyone);
  const createDraft = async (): Promise<string> =>
    (await calls.create({ requestId: "r", config: { provider: "mock", cwd: "/w" } })).payload
      .agentId;
  return { sessions, streams, a, b, manager, service, ops, calls, createDraft };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AgentStreamSubscriptions", () => {
  it("tracks the sessions of an agent, and a repeat subscribe leaves one", () => {
    const { streams, a, b } = harness();
    expect(streams.count("x")).toBe(0);
    expect([...streams.of("x")]).toEqual([]);

    streams.subscribe(a.session, "x");
    streams.subscribe(b.session, "x");
    streams.subscribe(a.session, "x");
    expect(streams.count("x")).toBe(2);
    expect([...streams.of("x")]).toEqual([b.session, a.session]);

    streams.unsubscribe(a.session, "x");
    streams.unsubscribe(a.session, "x");
    expect([...streams.of("x")]).toEqual([b.session]);
  });

  it("is full for a session holding the cap, except for an agent it already watches", () => {
    const { streams, a } = harness();
    for (let i = 0; i < AGENT_STREAM_SUBSCRIPTIONS_MAX; i++) {
      expect(streams.isFull(a.session, `agent-${i}`)).toBe(false);
      streams.subscribe(a.session, `agent-${i}`);
    }
    expect(streams.isFull(a.session, "one-more")).toBe(true);
    expect(streams.isFull(a.session, "agent-3")).toBe(false);
    streams.unsubscribe(a.session, "agent-3");
    expect(streams.isFull(a.session, "one-more")).toBe(false);
  });

  it("counts the cap per session", () => {
    const { streams, a, b } = harness();
    for (let i = 0; i < AGENT_STREAM_SUBSCRIPTIONS_MAX; i++) streams.subscribe(a.session, `x${i}`);
    expect(streams.isFull(b.session, "x0")).toBe(false);
  });

  it("forgets a closed session everywhere (SessionSubscriptions.disposeSession)", () => {
    const { sessions, streams, a, b } = harness();
    streams.subscribe(a.session, "x");
    streams.subscribe(a.session, "y");
    streams.subscribe(b.session, "x");

    sessions.disposeSession(a.session);

    expect([...streams.of("x")]).toEqual([b.session]);
    expect(streams.count("y")).toBe(0);
  });

  it("drops every subscriber of an archived or deleted agent and frees their slots", () => {
    const { sessions, streams, a, b } = harness();
    for (let i = 0; i < AGENT_STREAM_SUBSCRIPTIONS_MAX; i++) streams.subscribe(a.session, `x${i}`);
    streams.subscribe(b.session, "x0");

    streams.dropAgent("x0");

    expect(streams.count("x0")).toBe(0);
    expect(streams.isFull(a.session, "fresh")).toBe(false);
    expect(sessions.keysOf(b.session)).toEqual([]);
    expect(streams.count("x1")).toBe(1);
  });
});

describe("agent_stream delivery", () => {
  it("sends an agent's stream to its subscribers only, and agent_update to every session", async () => {
    const { streams, a, b, calls, createDraft } = harness();
    const agentId = await createDraft();
    streams.subscribe(a.session, agentId);

    await calls.sendSettled({ agentId, prompt: "#tool shell" });

    expect(streamKinds(a)).toEqual(expect.arrayContaining(["user_message", "tool_call"]));
    // Ephemeral partials reach the subscriber too.
    expect(
      a.received
        .map(messageOf)
        .some((m) => m.type === "agent_stream" && (m.event as { partial?: boolean }).partial),
    ).toBe(true);
    expect(streamKinds(b)).toEqual([]);
    expect(updateStatuses(a)).toEqual(expect.arrayContaining(["running", "idle"]));
    expect(updateStatuses(b)).toEqual(updateStatuses(a));
  });

  it("does not send agent X's frames to a subscriber of agent Y", async () => {
    const { streams, a, calls, createDraft } = harness();
    const x = await createDraft();
    const y = await createDraft();
    streams.subscribe(a.session, y);

    await calls.sendSettled({ agentId: x, prompt: "hello" });

    expect(streamKinds(a)).toEqual([]);
    await calls.sendSettled({ agentId: y, prompt: "hello" });
    expect(streamKinds(a, y).length).toBeGreaterThan(0);
  });

  it("still appends to the timeline what nobody received, and serialises nothing for it", async () => {
    const { manager, calls, createDraft } = harness();
    const agentId = await createDraft();
    const stringify = vi.spyOn(JSON, "stringify");

    await calls.sendSettled({ agentId, prompt: "hello" });

    const kinds = manager.timelines
      .get(agentId)!
      .allRows()
      .map((r) => r.event.kind);
    expect(kinds).toContain("user_message");
    expect(kinds).toContain("turn_completed");
    const streamEnvelopes = stringify.mock.calls.filter(([value]) => {
      const message = (value as { message?: { type?: string } } | undefined)?.message;
      return message?.type === "agent_stream";
    });
    expect(streamEnvelopes).toEqual([]);
  });

  it("appends a stream event with no subscriber without calling JSON.stringify", () => {
    const { streams } = harness();
    const timeline = new AgentTimelineStore({ now: () => NOW });
    const stringify = vi.spyOn(JSON, "stringify");

    appendStreamEvent("x", timeline, { kind: "turn_started" }, streams);
    appendStreamEvent("x", timeline, { kind: "queue_update", steering: [], followUp: [] }, streams);

    expect(timeline.rowCount()).toBe(1);
    expect(stringify).not.toHaveBeenCalled();
  });

  it("serialises one frame for several subscribers, with the row's seq and timestamp", () => {
    const { streams, a, b } = harness();
    streams.subscribe(a.session, "x");
    streams.subscribe(b.session, "x");
    const timeline = new AgentTimelineStore({ now: () => NOW });
    const stringify = vi.spyOn(JSON, "stringify");

    appendStreamEvent("x", timeline, { kind: "turn_started" }, streams);

    expect(stringify).toHaveBeenCalledTimes(1);
    const expected = {
      type: "session",
      message: {
        type: "agent_stream",
        agentId: "x",
        seq: 0,
        timestamp: NOW,
        event: { kind: "turn_started" },
      },
    };
    expect(a.received).toEqual([expected]);
    expect(b.received).toEqual([expected]);
  });

  it("sends nothing more to a session once it closed", async () => {
    const { sessions, streams, a, b, calls, createDraft } = harness();
    const agentId = await createDraft();
    streams.subscribe(a.session, agentId);
    streams.subscribe(b.session, agentId);
    await calls.sendSettled({ agentId, prompt: "one" });
    const before = streamKinds(a).length;
    expect(before).toBeGreaterThan(0);

    sessions.disposeSession(a.session);
    await calls.sendSettled({ agentId, prompt: "two" });

    expect(streamKinds(a)).toHaveLength(before);
    expect(streamKinds(b).length).toBeGreaterThan(before);
  });

  it("sends a steer message's user_message row to the subscribers through the same path", async () => {
    const { streams, a, b, calls, ops, createDraft } = harness();
    const agentId = await createDraft();
    await calls.sendSettled({ agentId, prompt: "first" });
    streams.subscribe(a.session, agentId);

    await ops.handleSteer({ agentId, message: "go left", clientMessageId: "m1" }, "steer");

    const rows = a.received
      .map(messageOf)
      .filter((m) => m.type === "agent_stream")
      .filter((m) => (m.event as AgentStreamEvent).kind === "user_message");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      agentId,
      event: { kind: "user_message", messageId: "m1", text: "go left" },
    });
    expect(typeof rows[0]!.seq).toBe("number");
    expect(streamKinds(b)).toEqual([]);
  });
});
