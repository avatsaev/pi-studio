import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import { MAX_HELD_EVENTS } from "../../held-events.js";
import { PiAgentClient } from "./agent.js";
import { mapPiEvent } from "./event-mapper.js";
import type { PiRpcTransport, PiTransportSpawnArgs } from "./rpc-transport.js";

/**
 * Pi's user and custom messages (features/extension-activity-timeline.md § Pi adapter): what the
 * event mapper makes of `message_start`/`message_end`, the events a session holds for its first
 * subscriber, and a dead process ending a run nobody started with `run()`.
 */

const messageEnd = (message: Record<string, unknown>): unknown => ({
  type: "message_end",
  message,
});

describe("message_end: user messages", () => {
  it("maps a user message to a user_message with its text and images and no messageId", () => {
    const event = mapPiEvent(
      messageEnd({
        role: "user",
        content: [
          { type: "text", text: "what is " },
          { type: "text", text: "this?" },
          { type: "image", data: "Zm9v", mimeType: "image/png" },
        ],
      }),
    );
    expect(event).toEqual({
      kind: "user_message",
      text: "what is this?",
      images: [{ mimeType: "image/png", data: "Zm9v" }],
    });
    expect(event).not.toHaveProperty("messageId");
  });

  it("takes a string content as its own text", () => {
    expect(mapPiEvent(messageEnd({ role: "user", content: "hello" }))).toEqual({
      kind: "user_message",
      text: "hello",
      images: undefined,
    });
  });

  it("maps nothing for message_start, whatever the role", () => {
    for (const role of ["user", "custom", "assistant", "toolResult"]) {
      expect(
        mapPiEvent({
          type: "message_start",
          message: { role, content: "x", customType: "t", display: true },
        }),
      ).toBeNull();
    }
  });

  it("maps nothing for assistant and tool result messages (they stream through other events)", () => {
    expect(mapPiEvent(messageEnd({ role: "assistant", content: [] }))).toBeNull();
    expect(mapPiEvent(messageEnd({ role: "toolResult", content: [] }))).toBeNull();
  });
});

describe("message_end: custom messages", () => {
  it("maps a displayed custom message to a custom_message with its type, text and images", () => {
    expect(
      mapPiEvent(
        messageEnd({
          role: "custom",
          customType: "probe-in-turn",
          display: true,
          content: [
            { type: "text", text: "note raised **during** the turn" },
            { type: "image", data: "Zm9v", mimeType: "image/png" },
          ],
          details: { secret: 1 },
        }),
      ),
    ).toEqual({
      kind: "custom_message",
      customType: "probe-in-turn",
      text: "note raised **during** the turn",
      images: [{ mimeType: "image/png", data: "Zm9v" }],
      details: { secret: 1 },
    });
  });

  it("carries details, and for a string content its text", () => {
    const event = mapPiEvent(
      messageEnd({ role: "custom", customType: "t", display: true, content: "hi", details: {} }),
    );
    expect(event).toEqual({ kind: "custom_message", customType: "t", text: "hi", details: {} });
  });

  it("omits details when absent or not JSON-serializable", () => {
    for (const details of [undefined, () => 1]) {
      const event = mapPiEvent(
        messageEnd({ role: "custom", customType: "t", display: true, content: "hi", details }),
      );
      expect(event).not.toHaveProperty("details");
      expect(event).not.toHaveProperty("detailsCut");
    }
  });

  it("trims details over 64 KiB to valid JSON and lists the cuts", () => {
    const event = mapPiEvent(
      messageEnd({
        role: "custom",
        customType: "t",
        display: true,
        content: "hi",
        details: { big: "x".repeat(200 * 1024), keep: 1 },
      }),
    ) as { details: { big: string; keep: number }; detailsCut?: { path: string }[] };
    expect(JSON.stringify(event.details).length).toBeLessThanOrEqual(64 * 1024);
    expect(event.details.keep).toBe(1);
    expect(event.detailsCut?.map((c) => c.path)).toEqual(["/big"]);
  });

  it("maps nothing when display is false or absent (D3)", () => {
    expect(
      mapPiEvent(messageEnd({ role: "custom", customType: "t", display: false, content: "x" })),
    ).toBeNull();
    expect(mapPiEvent(messageEnd({ role: "custom", customType: "t", content: "x" }))).toBeNull();
  });

  it("removes ANSI escape sequences from the text", () => {
    const event = mapPiEvent(
      messageEnd({
        role: "custom",
        customType: "t",
        display: true,
        content: "\u001b[38;5;5mstyled\u001b[39m \u001b]8;;https://x.y\u0007link\u001b]8;;\u0007",
      }),
    );
    expect(event).toEqual({ kind: "custom_message", customType: "t", text: "styled link" });
  });

  it("makes a row with the type and no text for empty content", () => {
    expect(
      mapPiEvent(messageEnd({ role: "custom", customType: "t", display: true, content: [] })),
    ).toEqual({ kind: "custom_message", customType: "t" });
  });
});

/** A transport the test drives by hand: no process, no scripted replies. */
class QuietTransport implements PiRpcTransport {
  readonly notifies: string[] = [];
  private readonly eventCbs = new Set<(event: unknown) => void>();

  constructor(readonly spawnArgs: PiTransportSpawnArgs) {}

  request(command: string): Promise<unknown> {
    return Promise.resolve(command === "get_state" ? { sessionFile: "/tmp/quiet.jsonl" } : {});
  }
  notify(command: string): void {
    this.notifies.push(command);
  }
  onEvent(cb: (event: unknown) => void): () => void {
    this.eventCbs.add(cb);
    return () => this.eventCbs.delete(cb);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
  fire(event: unknown): void {
    for (const cb of this.eventCbs) cb(event);
  }
}

async function openSession(logger?: { warn: (...args: unknown[]) => void }) {
  const spawns: QuietTransport[] = [];
  const client = new PiAgentClient({
    command: ["pi", "--mode", "rpc"],
    transportFactory: (args) => {
      const transport = new QuietTransport(args);
      spawns.push(transport);
      return transport;
    },
    binaryResolver: () => true,
    ...(logger ? { logger: { info: vi.fn(), error: vi.fn(), ...logger } } : {}),
  });
  const session = await client.createSession({ provider: "pi", cwd: "/work" });
  return { session, transport: spawns[0] as QuietTransport };
}

const customFrame = (text: string): unknown =>
  messageEnd({ role: "custom", customType: "early", display: true, content: text });

describe("events before the first subscriber", () => {
  it("are delivered to it first, in order, before anything newer", async () => {
    const { session, transport } = await openSession();
    transport.fire(customFrame("one"));
    transport.fire(customFrame("two"));

    const seen: AgentStreamEvent[] = [];
    session.subscribe((event) => seen.push(event));
    transport.fire(customFrame("three"));

    expect(seen.map((e) => (e.kind === "custom_message" ? e.text : e.kind))).toEqual([
      "one",
      "two",
      "three",
    ]);
  });

  it("are handed to the first subscriber only, and nothing is held after it", async () => {
    const { session, transport } = await openSession();
    transport.fire(customFrame("held"));
    const first: AgentStreamEvent[] = [];
    const unsubscribe = session.subscribe((e) => first.push(e));
    unsubscribe();
    transport.fire(customFrame("between subscribers"));

    const second: AgentStreamEvent[] = [];
    session.subscribe((e) => second.push(e));
    expect(first).toHaveLength(1);
    expect(second).toEqual([]);
  });

  it("are bounded: the 257th drops the oldest and one warning is logged", async () => {
    const warn = vi.fn();
    const { session, transport } = await openSession({ warn });
    for (let i = 0; i <= MAX_HELD_EVENTS; i++) transport.fire(customFrame(`e${i}`));
    transport.fire(customFrame(`e${MAX_HELD_EVENTS + 1}`));

    const seen: string[] = [];
    session.subscribe((e) => {
      if (e.kind === "custom_message") seen.push(e.text ?? "");
    });
    expect(seen).toHaveLength(MAX_HELD_EVENTS);
    expect(seen[0]).toBe("e2");
    expect(seen.at(-1)).toBe(`e${MAX_HELD_EVENTS + 1}`);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("a dead process ends a run nobody started with run()", () => {
  const reason = "pi process exited (code 137)";

  it("emits turn_failed with the reason while a run Pi started is active", async () => {
    const { session, transport } = await openSession();
    const seen: AgentStreamEvent[] = [];
    session.subscribe((e) => seen.push(e));
    transport.fire({ type: "agent_start" });

    transport.fire({ type: "error", error: reason });

    expect(seen).toEqual([{ kind: "turn_started" }, { kind: "turn_failed", error: reason }]);
  });

  it("emits nothing once the run has settled", async () => {
    const { session, transport } = await openSession();
    const seen: AgentStreamEvent[] = [];
    session.subscribe((e) => seen.push(e));
    transport.fire({ type: "agent_start" });
    transport.fire({ type: "agent_settled" });

    transport.fire({ type: "error", error: reason });

    expect(seen.map((e) => e.kind)).toEqual(["turn_started", "turn_completed"]);
  });
});
