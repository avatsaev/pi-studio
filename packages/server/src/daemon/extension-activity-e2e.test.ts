import { afterEach, describe, expect, it, vi } from "vitest";

import type { MockAgentSession } from "../agent/providers/mock/mock-provider.js";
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
 * Extension activity over the real dev daemon (features/extension-activity-timeline.md): the mock
 * provider's `#ext` recipes stand in for a Pi extension, and a real WebSocket client sees what an
 * external client would: custom messages, injected user messages, and turns the session starts on
 * its own, with the status and `busy` rules of a client's turn.
 */

let handle: DevBootstrapHandle | undefined;
let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  await handle?.close();
  client = undefined;
  handle = undefined;
});

/** Delay of `#ext idle`'s out-of-turn activity: the custom message after one, the turn after two, its end after three. */
const EXT_DELAY_MS = 120;

async function boot(): Promise<TestClient> {
  handle = startDevDaemon({
    host: "127.0.0.1",
    port: 0,
    logger: silentLogger(),
    mockTurnDelayMs: 0,
    mockExtDelayMs: EXT_DELAY_MS,
  });
  client = await connectTestClient(await listeningPort(handle.httpServer));
  return client;
}

/** How many frames the client held once its agent existed: the statuses that matter come after. */
let createdAt = 0;

async function newAgent(c: TestClient): Promise<string> {
  const agentId = createdAgentId(
    await c.rpc("create_agent_request", { config: { provider: "mock", cwd: "/tmp" } }),
  );
  expect((await c.subscribeStream(agentId)).ok).toBe(true);
  createdAt = c.frames.length;
  return agentId;
}

type Wire = {
  kind: string;
  text?: string;
  customType?: string;
  messageId?: string;
  phase?: string;
  details?: unknown;
};

/** Every `agent_stream` event `c` received for `agentId`, in order. */
const streamEvents = (c: TestClient, agentId: string): Wire[] =>
  c.frames
    .map(messageOf)
    .filter((m) => m.type === "agent_stream" && m.agentId === agentId)
    .map((m) => m.event as Wire);

/** What a fetch of the whole timeline holds, flattened to events. */
async function fetchedEvents(c: TestClient, agentId: string): Promise<Wire[]> {
  const page = await c.rpc("fetch_agent_timeline_request", { agentId, direction: "after" });
  return (page.items as Array<Record<string, unknown>>).flatMap((item) =>
    Array.isArray(item.events) ? (item.events as Wire[]) : [item.event as Wire],
  );
}

const kinds = (events: Wire[]): string[] => events.map((e) => e.kind);

/** The `agent_update` statuses of `agentId` `c` received since the agent was created, in order. */
const statuses = (c: TestClient, agentId: string): string[] =>
  c.frames
    .slice(createdAt)
    .map(messageOf)
    .filter((m) => m.type === "agent_update" && m.agentId === agentId && m.status !== undefined)
    .map((m) => m.status as string);

const hasStatus =
  (agentId: string, status: string) =>
  (frame: WireFrame): boolean => {
    const m = messageOf(frame);
    return m.type === "agent_update" && m.agentId === agentId && m.status === status;
  };

/** Sends `prompt` and resolves once the agent is `idle` again. */
async function sendAndSettle(c: TestClient, agentId: string, prompt: string): Promise<void> {
  const from = c.frames.length;
  await c.rpc("send_agent_prompt", { agentId, prompt });
  await c.waitFor((frame) => c.frames.indexOf(frame) >= from && hasStatus(agentId, "idle")(frame));
}

const sessionOf = (agentId: string): MockAgentSession =>
  handle?.manager.get(agentId)?.session as MockAgentSession;

describe("#ext custom", () => {
  it("records one custom_message between the turn's rows, on the wire and in a fetch", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "#ext custom");

    const live = streamEvents(c, agentId);
    expect(kinds(live)).toEqual([
      "user_message",
      "turn_started",
      "custom_message",
      "assistant_message",
      "turn_completed",
    ]);
    expect(live[2]).toMatchObject({ customType: "probe-note" });
    expect(live[2]?.text).toContain("**during**");
    expect(kinds(await fetchedEvents(c, agentId))).toEqual(kinds(live));
  });
});

describe("#ext details", () => {
  it("carries details on the live custom_message and on a refetch of the timeline", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "#ext details");

    const details = { jobId: "j1a2b3", state: "completed", exitCode: 0, durationMs: 1840 };
    const live = streamEvents(c, agentId).find((e) => e.kind === "custom_message");
    expect(live).toMatchObject({ customType: "probe-status", details });
    expect(live).not.toHaveProperty("detailsCut");

    const fetched = (await fetchedEvents(c, agentId)).find((e) => e.kind === "custom_message");
    expect(fetched).toEqual(live);
  });
});

describe("#ext inject", () => {
  it("records the injected message once, and the client's own prompt once", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "#ext inject");

    const users = streamEvents(c, agentId).filter((e) => e.kind === "user_message");
    expect(users.map((e) => e.text)).toEqual(["#ext inject", "injected by an extension"]);
    // The injected one is a plain row with a daemon-minted id.
    expect(users[1]?.messageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(users[1]?.messageId).not.toBe(users[0]?.messageId);
  });
});

describe("#ext early", () => {
  it("records a message the next session sent before anything subscribed", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "#ext early");
    const before = streamEvents(c, agentId).length;

    // A resume starts a fresh session: the one that speaks first.
    await c.rpc("resume_agent", { agentId });
    await c.waitFor(() => streamEvents(c, agentId).some((e) => e.customType === "mock-early"));

    const added = streamEvents(c, agentId).slice(before);
    expect(added).toEqual([
      { kind: "custom_message", customType: "mock-early", text: "sent before anything subscribed" },
    ]);
    expect(await fetchedEvents(c, agentId)).toContainEqual(added[0]);
    // Nothing changed the status: a message is not a turn.
    expect(statuses(c, agentId).at(-1)).toBe("idle");
  });
});

describe("#ext idle", () => {
  /** The idle recipe, up to the point the turn the session started is running. */
  async function startIdleRecipe(c: TestClient, agentId: string): Promise<void> {
    await sendAndSettle(c, agentId, "#ext idle");
    const settledAt = c.frames.length;
    await c.waitFor(
      (frame) => c.frames.indexOf(frame) >= settledAt && hasStatus(agentId, "running")(frame),
    );
  }

  /** Resolves at the nth `idle` update of `agentId` since its creation (the first is the `#ext idle` prompt's own turn). */
  const nthIdle = (c: TestClient, agentId: string, n: number): Promise<WireFrame> =>
    c.waitFor(
      (frame) =>
        hasStatus(agentId, "idle")(frame) &&
        statuses(c, agentId).filter((s) => s === "idle").length >= n,
    );

  it("records a custom message with the status untouched, then runs a whole turn as a client's turn", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "#ext idle");
    const settledAt = c.frames.length;

    await c.waitFor(
      (frame) => c.frames.indexOf(frame) >= settledAt && hasStatus(agentId, "running")(frame),
    );
    // The custom message came first and changed no status.
    const between = c.frames.slice(settledAt).map(messageOf);
    const customAt = between.findIndex(
      (m) => m.type === "agent_stream" && (m.event as Wire).kind === "custom_message",
    );
    const runningAt = between.findIndex((m) => m.type === "agent_update" && m.status === "running");
    expect(customAt).toBeGreaterThanOrEqual(0);
    expect(customAt).toBeLessThan(runningAt);
    expect(between.slice(0, runningAt).some((m) => m.type === "agent_update")).toBe(false);

    await nthIdle(c, agentId, 2);
    const after = streamEvents(c, agentId).slice(4);
    expect(kinds(after)).toEqual([
      "custom_message",
      "turn_started",
      "user_message",
      "assistant_message",
      "turn_completed",
    ]);
    // `running` once, then exactly one `idle`, for the turn the session started.
    expect(statuses(c, agentId)).toEqual(["running", "idle", "running", "idle"]);
    expect(kinds(await fetchedEvents(c, agentId)).slice(-5)).toEqual(kinds(after));
    expect(handle?.manager.isClaimed(agentId)).toBe(false);
  });

  it("refuses a send as busy while the turn the session started runs", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await startIdleRecipe(c, agentId);

    const refused = await c.rpcFrame("send_agent_prompt", { agentId, prompt: "no" });
    expect(messageOf(refused)).toMatchObject({ type: "rpc_error" });
    expect(JSON.stringify(messageOf(refused))).toContain("busy");

    await nthIdle(c, agentId, 2);
    // Free again once it ended.
    await sendAndSettle(c, agentId, "hello");
  });

  it("ends the turn as turn_canceled and idle when interrupted", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await startIdleRecipe(c, agentId);

    const answer = await c.rpc("interrupt_agent", { agentId });
    expect(answer.ok).toBe(true);
    await nthIdle(c, agentId, 2);

    expect(streamEvents(c, agentId).at(-1)?.kind).toBe("turn_canceled");
    expect(statuses(c, agentId)).toEqual(["running", "idle", "running", "idle"]);
    expect(handle?.manager.isClaimed(agentId)).toBe(false);
  });

  it("ends the turn as turn_failed and error when the process dies, releasing the claim", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await startIdleRecipe(c, agentId);

    sessionOf(agentId).crash("pi process exited (code 137)");
    await c.waitFor(hasStatus(agentId, "error"));

    expect(streamEvents(c, agentId).at(-1)).toEqual({
      kind: "turn_failed",
      error: "pi process exited (code 137)",
    });
    expect(handle?.manager.isClaimed(agentId)).toBe(false);
    expect(handle?.manager.get(agentId)?.record.lastStatus).toBe("error");
  });

  it("releases the claim and sends no agent_update when the agent is archived during the turn", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await startIdleRecipe(c, agentId);
    const updatesBefore = statuses(c, agentId).length;

    await c.rpc("archive_agent", { agentId });
    await c.waitFor((frame) => messageOf(frame).type === "agent_archived");

    await vi.waitFor(() => expect(handle?.manager.isClaimed(agentId)).toBe(false));
    expect(handle?.manager.get(agentId)?.record.lastStatus).toBe("closed");
    expect(
      statuses(c, agentId)
        .slice(updatesBefore)
        .filter((s) => s !== "closed"),
    ).toEqual([]);
  });
});

describe("a manual compaction", () => {
  it("records exactly one started and one terminal row", async () => {
    const c = await boot();
    const agentId = await newAgent(c);
    await sendAndSettle(c, agentId, "hello");

    await c.rpc("agent_compact_request", { agentId });

    const phases = streamEvents(c, agentId)
      .filter((e) => e.kind === "compaction")
      .map((e) => e.phase);
    expect(phases).toEqual(["started", "completed"]);
    expect(statuses(c, agentId).at(-1)).toBe("idle");
  });
});
