import { afterEach, describe, expect, it } from "vitest";

import { silentLogger } from "../logging/logger.js";
import {
  connectTestClient,
  listeningPort,
  messageOf,
  type TestClient,
  type WireFrame,
} from "../test-support/daemon-test-client.js";
import { createdAgentId } from "../test-support/wire-answers.js";
import { startDevDaemon, type DevBootstrapHandle } from "./dev-bootstrap.js";

/**
 * Agent stream subscriptions over the real dev daemon (features/daemon-performance.md § B2): an
 * agent's `agent_stream` frames reach the connections subscribed to it and nobody else, and a
 * subscription that starts while a turn streams loses and repeats nothing.
 */

let handle: DevBootstrapHandle | undefined;
const clients: TestClient[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  await handle?.close();
  handle = undefined;
});

async function boot(mockTurnDelayMs = 0): Promise<{ port: number }> {
  handle = startDevDaemon({ host: "127.0.0.1", port: 0, logger: silentLogger(), mockTurnDelayMs });
  return { port: await listeningPort(handle.httpServer) };
}

async function open(port: number): Promise<TestClient> {
  const c = await connectTestClient(port);
  clients.push(c);
  return c;
}

const streamFrames = (c: TestClient, agentId: string): WireFrame[] =>
  c.frames.map(messageOf).filter((m) => m.type === "agent_stream" && m.agentId === agentId);

/** The events of projected items, flattened: what a client replays. */
function eventsOf(items: unknown[]): Array<{ kind: string; text?: string }> {
  return (items as Array<Record<string, unknown>>).flatMap((item) =>
    Array.isArray(item.events)
      ? (item.events as Array<{ kind: string; text?: string }>)
      : [item.event as { kind: string; text?: string }],
  );
}

/** Resolves at the first `idle` update of `agentId` that `c` received at or after frame `from`. */
const idleSince = (c: TestClient, agentId: string, from: number): Promise<WireFrame> =>
  c.waitFor((frame) => {
    const m = messageOf(frame);
    return (
      c.frames.indexOf(frame) >= from &&
      m.type === "agent_update" &&
      m.agentId === agentId &&
      m.status === "idle"
    );
  });

describe("agent stream subscriptions over the dev daemon", () => {
  it("sends agent_stream to the subscribed connection only, and agent_update to both", async () => {
    const { port } = await boot();
    const [a, b] = [await open(port), await open(port)];
    const agentId = createdAgentId(
      await a.rpc("create_agent_request", { config: { provider: "mock", cwd: "/tmp" } }),
    );
    expect((await a.subscribeStream(agentId)).ok).toBe(true);

    const fromA = a.frames.length;
    await a.rpc("send_agent_prompt", { agentId, prompt: "hello" });
    await idleSince(a, agentId, fromA);
    // A reply on b's own socket proves it has received everything sent to it before.
    await b.rpc("list_agents_request");
    expect(
      b.frames.map(messageOf).some((m) => m.type === "agent_update" && m.status === "idle"),
    ).toBe(true);

    const kinds = streamFrames(a, agentId).map((m) => (m.event as { kind: string }).kind);
    expect(kinds).toEqual(["user_message", "turn_started", "assistant_message", "turn_completed"]);
    expect(streamFrames(b, agentId)).toEqual([]);
  });

  it("holds every recorded row exactly once when it subscribes while the turn streams", async () => {
    const { port } = await boot(200);
    const [a, b] = [await open(port), await open(port)];
    const agentId = createdAgentId(
      await a.rpc("create_agent_request", { config: { provider: "mock", cwd: "/tmp" } }),
    );
    await a.rpc("send_agent_prompt", { agentId, prompt: "hello" });
    // The mock holds the answer and turn_completed back 200 ms: wait until turn_started is
    // recorded, which a fetch shows.
    for (;;) {
      const page = await b.rpc("fetch_agent_timeline_request", { agentId, direction: "after" });
      if (eventsOf(page.items as unknown[]).some((e) => e.kind === "turn_started")) break;
    }

    const snapshot = await b.subscribeStream(agentId, 50);
    expect(snapshot.ok).toBe(true);
    const held = eventsOf(snapshot.items as unknown[]).map((e) => e.kind);
    expect(held).toEqual(["user_message", "turn_started"]);

    await b.waitFor((frame) => {
      const m = messageOf(frame);
      return m.type === "agent_stream" && (m.event as { kind: string }).kind === "turn_completed";
    });
    const frames = streamFrames(b, agentId);
    for (const frame of frames)
      expect(frame.seq as number).toBeGreaterThan(snapshot.seqEnd as number);
    expect(frames.map((m) => (m.event as { kind: string }).kind)).toEqual([
      "assistant_message",
      "turn_completed",
    ]);

    // The page plus the frames are exactly what a whole fetch holds.
    const fetched = await b.rpc("fetch_agent_timeline_request", { agentId, direction: "after" });
    expect(fetched.timelineId).toBe(snapshot.timelineId);
    expect([...held, ...frames.map((m) => (m.event as { kind: string }).kind)]).toEqual(
      eventsOf(fetched.items as unknown[]).map((e) => e.kind),
    );
  });

  it("answers `unchanged` to a reconnect that holds the timeline, and a page once rows were added", async () => {
    const { port } = await boot();
    const a = await open(port);
    const created = a.frames.length;
    const agentId = createdAgentId(
      await a.rpc("create_agent_request", {
        config: { provider: "mock", cwd: "/tmp" },
        initialPrompt: "hello",
      }),
    );
    await idleSince(a, agentId, created);
    const first = await a.subscribeStream(agentId, 50);

    const again = await a.rpc("agent_stream_subscribe_request", {
      agentId,
      limit: 50,
      known: { timelineId: first.timelineId, seqEnd: first.seqEnd },
    });
    expect(again).toMatchObject({ ok: true, unchanged: true, timelineId: first.timelineId });
    expect(again).not.toHaveProperty("items");

    const from = a.frames.length;
    await a.rpc("send_agent_prompt", { agentId, prompt: "more" });
    await idleSince(a, agentId, from);
    const stale = await a.rpc("agent_stream_subscribe_request", {
      agentId,
      limit: 50,
      known: { timelineId: first.timelineId, seqEnd: first.seqEnd },
    });
    expect(stale).not.toHaveProperty("unchanged");
    expect((stale.items as unknown[]).length).toBeGreaterThan(0);
  });

  it("refuses an unknown agent without an rpc_error and registers nothing", async () => {
    const { port } = await boot();
    const a = await open(port);
    expect(await a.subscribeStream("no-such-agent")).toEqual({
      type: "agent_stream_subscribe_response",
      requestId: expect.any(String),
      ok: false,
      error: "not_found",
    });
  });

  it("stops sending after the connection closes, and keeps sending to the others", async () => {
    const { port } = await boot();
    const [a, b] = [await open(port), await open(port)];
    const agentId = createdAgentId(
      await a.rpc("create_agent_request", { config: { provider: "mock", cwd: "/tmp" } }),
    );
    await a.subscribeStream(agentId);
    await b.subscribeStream(agentId);
    await a.close();

    const from = b.frames.length;
    await b.rpc("send_agent_prompt", { agentId, prompt: "hello" });
    await idleSince(b, agentId, from);
    expect(streamFrames(b, agentId).length).toBeGreaterThan(0);
  });

  it("a fork leaves the source subscription and timeline untouched", async () => {
    const { port } = await boot();
    const a = await open(port);
    const created = a.frames.length;
    const agentId = createdAgentId(
      await a.rpc("create_agent_request", {
        config: { provider: "mock", cwd: "/tmp" },
        initialPrompt: "hello",
      }),
    );
    await idleSince(a, agentId, created);
    const before = await a.subscribeStream(agentId, 50);

    const messages = (await a.rpc("agent_fork_messages_request", { agentId })) as unknown as {
      payload: { messages: { entryId: string }[] };
    };
    const entryId = messages.payload.messages[0]?.entryId ?? "";
    await a.rpc("agent_fork_request", { agentId, entryId });
    const after = await a.subscribeStream(agentId, 50);
    expect(after.ok).toBe(true);
    expect(after.timelineId).toBe(before.timelineId);

    const framesBefore = streamFrames(a, agentId).length;
    const from = a.frames.length;
    await a.rpc("send_agent_prompt", { agentId, prompt: "after the fork" });
    await idleSince(a, agentId, from);
    expect(streamFrames(a, agentId).length).toBeGreaterThan(framesBefore);
  });
});
