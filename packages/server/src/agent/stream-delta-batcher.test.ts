import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";

import { STREAM_BATCH_MS, createStreamDeltaBatcher } from "./stream-delta-batcher.js";

/** A fake clock for the batcher's timer: `advance` runs what is due, in order. */
function clock() {
  let now = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; callback: () => void }>();
  return {
    schedule: (callback: () => void, delayMs: number) => {
      const id = nextId++;
      timers.set(id, { at: now + delayMs, callback });
      return () => timers.delete(id);
    },
    advance(ms: number): void {
      now += ms;
      for (const [id, timer] of [...timers].toSorted((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.callback();
      }
    },
    pending: () => timers.size,
  };
}

function setup() {
  const time = clock();
  const delivered: AgentStreamEvent[] = [];
  const batcher = createStreamDeltaBatcher({
    deliver: (event) => delivered.push(event),
    schedule: time.schedule,
  });
  return { time, delivered, batcher };
}

const text = (
  t: string,
  extra: { messageId?: string; final?: boolean } = {},
): AgentStreamEvent => ({
  kind: "assistant_message",
  text: t,
  ...extra,
});

describe("createStreamDeltaBatcher", () => {
  it("delivers 100 text deltas of one message within 30 ms as one event with the joined text", () => {
    const { time, delivered, batcher } = setup();
    for (let i = 0; i < 100; i++) {
      batcher.accept(text(`${i},`, { messageId: "m1" }));
      time.advance(0.3);
    }
    expect(delivered).toEqual([]);

    time.advance(STREAM_BATCH_MS);

    expect(delivered).toHaveLength(1);
    const expected = Array.from({ length: 100 }, (_, i) => `${i},`).join("");
    expect(delivered[0]).toEqual({ kind: "assistant_message", messageId: "m1", text: expected });
  });

  it("delivers the held text 40 ms after its first chunk, not after its last", () => {
    const { time, delivered, batcher } = setup();
    batcher.accept(text("a", { messageId: "m" }));
    time.advance(30);
    batcher.accept(text("b", { messageId: "m" }));
    time.advance(9);
    expect(delivered).toEqual([]);
    time.advance(1);
    expect(delivered).toEqual([{ kind: "assistant_message", messageId: "m", text: "ab" }]);

    // The next chunk starts a new batch with a new timer.
    batcher.accept(text("c", { messageId: "m" }));
    time.advance(40);
    expect(delivered).toHaveLength(2);
    expect(delivered[1]).toMatchObject({ text: "c" });
  });

  it("delivers held text before a tool call, which goes on unchanged", () => {
    const { delivered, batcher, time } = setup();
    batcher.accept(text("thinking out loud", { messageId: "m" }));
    const call: AgentStreamEvent = { kind: "tool_call", callId: "c1", tool: { kind: "shell" } };
    batcher.accept(call);

    expect(delivered).toEqual([
      { kind: "assistant_message", messageId: "m", text: "thinking out loud" },
      call,
    ]);
    // The timer of the delivered batch is gone: nothing is delivered twice.
    expect(time.pending()).toBe(0);
    time.advance(100);
    expect(delivered).toHaveLength(2);
  });

  it("delivers deltas then a final chunk at once, as one event with the text and final: true", () => {
    const { time, delivered, batcher } = setup();
    batcher.accept(text("one ", { messageId: "m" }));
    batcher.accept(text("two", { messageId: "m" }));
    batcher.accept(text(" three", { messageId: "m", final: true }));

    expect(delivered).toEqual([
      { kind: "assistant_message", messageId: "m", text: "one two three", final: true },
    ]);
    expect(time.pending()).toBe(0);
  });

  it("passes a final chunk with no held text, and a final-only close of a block, straight on", () => {
    const { delivered, batcher } = setup();
    batcher.accept({ kind: "assistant_message", messageId: "m", final: true });
    batcher.accept({ kind: "reasoning", final: true });
    expect(delivered).toEqual([
      { kind: "assistant_message", messageId: "m", final: true },
      { kind: "reasoning", final: true },
    ]);
  });

  it("delivers held assistant text first, as its own event, when a reasoning chunk follows", () => {
    const { time, delivered, batcher } = setup();
    batcher.accept(text("answer", { messageId: "m" }));
    batcher.accept({ kind: "reasoning", text: "hmm" });

    expect(delivered).toEqual([{ kind: "assistant_message", messageId: "m", text: "answer" }]);
    time.advance(STREAM_BATCH_MS);
    expect(delivered).toEqual([
      { kind: "assistant_message", messageId: "m", text: "answer" },
      { kind: "reasoning", text: "hmm" },
    ]);
  });

  it("does not join chunks of another message id", () => {
    const { time, delivered, batcher } = setup();
    batcher.accept(text("first", { messageId: "m1" }));
    batcher.accept(text("second", { messageId: "m2" }));
    time.advance(STREAM_BATCH_MS);

    expect(delivered.map((e) => (e.kind === "assistant_message" ? e.text : ""))).toEqual([
      "first",
      "second",
    ]);
  });

  it("joins reasoning chunks, and keeps the final flag of the last chunk", () => {
    const { delivered, batcher } = setup();
    batcher.accept({ kind: "reasoning", text: "a" });
    batcher.accept({ kind: "reasoning", text: "b" });
    batcher.accept({ kind: "reasoning", final: true });

    expect(delivered).toEqual([{ kind: "reasoning", text: "ab", final: true }]);
  });

  it("flush delivers what is held, once, and is a no-op with nothing held", () => {
    const { time, delivered, batcher } = setup();
    batcher.flush();
    expect(delivered).toEqual([]);

    batcher.accept(text("tail", { messageId: "m" }));
    batcher.flush();
    batcher.flush();
    time.advance(100);

    expect(delivered).toEqual([{ kind: "assistant_message", messageId: "m", text: "tail" }]);
  });

  it("does not mutate an event it was given", () => {
    const { time, delivered, batcher } = setup();
    const first = text("a", { messageId: "m" });
    batcher.accept(first);
    batcher.accept(text("b", { messageId: "m" }));
    time.advance(STREAM_BATCH_MS);

    expect(first).toEqual({ kind: "assistant_message", messageId: "m", text: "a" });
    expect(delivered[0]).toMatchObject({ text: "ab" });
  });
});
