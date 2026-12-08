import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";

import { EXT_IDLE_PROMPT, EXT_INJECTED_TEXT } from "./ext-script.js";
import { MockAgentClient, MockAgentSession } from "./mock-provider.js";

/** `#ext` recipes (features/extension-activity-timeline.md § Mock provider), driven through a mock session. */

const EXT_DELAY_MS = 15;

async function openSession(
  client = new MockAgentClient({ turnDelayMs: 0, extDelayMs: EXT_DELAY_MS }),
) {
  const session = (await client.createSession({
    provider: "mock",
    cwd: "/tmp",
  })) as MockAgentSession;
  const events: AgentStreamEvent[] = [];
  session.subscribe((event) => events.push(event));
  return { client, session, events };
}

const kinds = (events: AgentStreamEvent[]): string[] => events.map((e) => e.kind);

describe("#ext custom", () => {
  it("emits a custom message with markdown inside the turn, then the echo", async () => {
    const { session, events } = await openSession();
    await session.run("#ext custom");

    expect(kinds(events)).toEqual([
      "turn_started",
      "custom_message",
      "assistant_message",
      "turn_completed",
    ]);
    const custom = events[1];
    expect(custom?.kind === "custom_message" && custom.customType).toBe("probe-note");
    expect(custom?.kind === "custom_message" && custom.text).toContain("**during**");
  });
});

describe("#ext inject", () => {
  it("emits a user message with no messageId, then the assistant's answer to it", async () => {
    const { session, events } = await openSession();
    await session.run("#ext inject");

    expect(kinds(events)).toEqual([
      "turn_started",
      "user_message",
      "assistant_message",
      "turn_completed",
    ]);
    const injected = events[1];
    expect(injected).toEqual({ kind: "user_message", text: EXT_INJECTED_TEXT });
    expect(injected).not.toHaveProperty("messageId");
  });
});

describe("#ext idle", () => {
  it("ends the turn, then sends a custom message and runs a whole turn with no run() in flight", async () => {
    const { session, events } = await openSession();
    await session.run("#ext idle");
    expect(kinds(events)).toEqual(["turn_started", "assistant_message", "turn_completed"]);

    // Nothing waits on a run() from here on: what follows is the session's own doing.
    const idleTurn = Promise.withResolvers<void>();
    session.subscribe((event) => {
      if (event.kind === "turn_completed") idleTurn.resolve();
    });
    await idleTurn.promise;

    expect(kinds(events).slice(3)).toEqual([
      "custom_message",
      "turn_started",
      "user_message",
      "assistant_message",
      "turn_completed",
    ]);
    const customAt = events.findIndex((e) => e.kind === "custom_message");
    expect(events[customAt]).toMatchObject({ customType: "mock-idle" });
    expect(events.at(-3)).toMatchObject({ kind: "user_message", text: EXT_IDLE_PROMPT });
  });

  it("is interruptible while its own turn runs, and close() cancels what is still scheduled", async () => {
    const { session, events } = await openSession();
    await session.run("#ext idle");
    const started = Promise.withResolvers<void>();
    session.subscribe((event) => {
      if (event.kind === "user_message") started.resolve();
    });
    await started.promise;

    await session.interrupt();
    expect(events.at(-1)?.kind).toBe("turn_canceled");

    await session.close();
    const count = events.length;
    await new Promise((resolve) => setTimeout(resolve, EXT_DELAY_MS * 4));
    expect(events).toHaveLength(count);
  });

  it("is a turn crash() can fail while the session runs it on its own", async () => {
    const { session, events } = await openSession();
    await session.run("#ext idle");
    const started = Promise.withResolvers<void>();
    session.subscribe((event) => {
      if (event.kind === "user_message") started.resolve();
    });
    await started.promise;

    session.crash("killed");
    expect(events.at(-1)).toEqual({ kind: "turn_failed", error: "killed" });
  });
});

describe("#ext early", () => {
  it("makes the next session the client creates emit a custom message before any subscriber", async () => {
    const client = new MockAgentClient({ turnDelayMs: 0, extDelayMs: EXT_DELAY_MS });
    const { session } = await openSession(client);
    await session.run("#ext early");

    const next = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const seen: AgentStreamEvent[] = [];
    next.subscribe((event) => seen.push(event));

    expect(seen).toEqual([
      { kind: "custom_message", customType: "mock-early", text: "sent before anything subscribed" },
    ]);

    // One session only: the one after that is quiet again.
    const third = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    const quiet: AgentStreamEvent[] = [];
    third.subscribe((event) => quiet.push(event));
    expect(quiet).toEqual([]);
  });

  it("is delivered to a resumed session too", async () => {
    const client = new MockAgentClient({ turnDelayMs: 0 });
    const { session } = await openSession(client);
    await session.run("#ext early");

    const resumed = (await client.resumeSession(
      { provider: "mock", nativeHandle: "mock:x" },
      { cwd: "/tmp" },
    )) as MockAgentSession;
    const seen: AgentStreamEvent[] = [];
    resumed.subscribe((event) => seen.push(event));
    expect(kinds(seen)).toEqual(["custom_message"]);
  });
});

describe("#ext help", () => {
  it("lists the recipes as assistant text and starts nothing else", async () => {
    const { session, events } = await openSession();
    await session.run("#ext help");

    expect(kinds(events)).toEqual(["turn_started", "assistant_message", "turn_completed"]);
    const text = events[1]?.kind === "assistant_message" ? events[1].text : "";
    for (const recipe of ["custom", "inject", "idle", "early"])
      expect(text).toContain(`#ext ${recipe}`);
  });
});

describe("events before the first subscriber", () => {
  it("are held and delivered to it first, bounded at 256 with the oldest dropped", async () => {
    const client = new MockAgentClient({ turnDelayMs: 0 });
    const session = (await client.createSession({
      provider: "mock",
      cwd: "/tmp",
    })) as MockAgentSession;
    // `emit` is the session's own; reach it through a recipe that emits outside any subscriber.
    const emit = (session as unknown as { emit: (event: AgentStreamEvent) => void }).emit.bind(
      session,
    );
    for (let i = 0; i < 300; i++) emit({ kind: "custom_message", customType: "t", text: `e${i}` });

    const seen: string[] = [];
    session.subscribe((event) => {
      if (event.kind === "custom_message") seen.push(event.text ?? "");
    });
    expect(seen).toHaveLength(256);
    expect(seen[0]).toBe("e44");
    expect(seen.at(-1)).toBe("e299");
  });
});
