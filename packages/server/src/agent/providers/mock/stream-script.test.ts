import { describe, expect, it } from "vitest";

import {
  getStreamScriptHelpText,
  parseStreamScript,
  STREAM_SCRIPT_RECIPES,
  streamScriptEvents,
  SVG_STREAM_TEXT,
  THINK_STREAM_LINES,
} from "./stream-script.js";

describe("parseStreamScript", () => {
  it("returns null for an ordinary prompt or a later mention", () => {
    expect(parseStreamScript("hello")).toBeNull();
    expect(parseStreamScript("explain #stream please")).toBeNull();
    expect(parseStreamScript("#streams")).toBeNull();
  });

  it("treats a bare #stream and an unknown recipe as help", () => {
    expect(parseStreamScript("#stream")).toBe("help");
    expect(parseStreamScript("#stream banana")).toBe("help");
  });

  it("parses every documented recipe, with a case-insensitive sentinel", () => {
    for (const recipe of STREAM_SCRIPT_RECIPES) {
      expect(parseStreamScript(`#stream ${recipe}`)).toBe(recipe);
    }
    expect(parseStreamScript("#STREAM fail")).toBe("fail");
  });

  it("help text names every recipe", () => {
    for (const recipe of STREAM_SCRIPT_RECIPES) {
      expect(getStreamScriptHelpText()).toContain(`#stream ${recipe}`);
    }
  });
});

describe("streamScriptEvents", () => {
  it("every recipe ends on a terminal turn event", () => {
    for (const recipe of ["reasoning", "think", "fail", "error", "long", "svg"] as const) {
      const events = streamScriptEvents(recipe, "t1", "m1");
      const last = events.at(-1);
      expect(last?.kind === "turn_completed" || last?.kind === "turn_failed").toBe(true);
    }
  });

  it("long emits 1200 projected items: an assistant message and a completed tool call per round", () => {
    const events = streamScriptEvents("long", "t1", "m1");
    const messages = events.filter((e) => e.kind === "assistant_message");
    const calls = events.filter((e) => e.kind === "tool_call");
    expect(messages).toHaveLength(600);
    expect(new Set(messages.map((e) => e.messageId)).size).toBe(600);
    // Each call starts and ends, so a replay shows 600 cards.
    expect(calls).toHaveLength(1200);
    expect(new Set(calls.map((e) => e.callId)).size).toBe(600);
    // Messages differ in length, which is what gives the list rows of different heights.
    expect(new Set(messages.map((e) => e.text?.length)).size).toBeGreaterThan(5);
  });

  it("error emits an error event before turn_failed", () => {
    expect(streamScriptEvents("error", "t1", "m1").map((e) => e.kind)).toEqual([
      "error",
      "turn_failed",
    ]);
  });

  it("think writes a long reasoning block line by line, then closes it before the echo", () => {
    const events = streamScriptEvents("think", "t1", "m1");
    const deltas = events.filter((e) => e.kind === "reasoning" && e.final === undefined);
    expect(deltas.length).toBeGreaterThan(12);
    expect(deltas.map((e) => (e.kind === "reasoning" ? e.text : "")).join("")).toBe(
      THINK_STREAM_LINES.join("\n"),
    );
    expect(events.slice(-3).map((e) => e.kind)).toEqual([
      "reasoning",
      "assistant_message",
      "turn_completed",
    ]);
  });

  it("svg writes its text in small deltas, then closes the message and the turn", () => {
    const events = streamScriptEvents("svg", "t1", "m1");
    const deltas = events.slice(0, -2);
    expect(deltas.length).toBeGreaterThan(50);
    expect(deltas.every((e) => e.kind === "assistant_message" && e.final === undefined)).toBe(true);
    expect(deltas.map((e) => (e.kind === "assistant_message" ? e.text : "")).join("")).toBe(
      SVG_STREAM_TEXT,
    );
    expect(events.slice(-2)).toEqual([
      { kind: "assistant_message", messageId: "m1", final: true },
      { kind: "turn_completed", turnId: "t1" },
    ]);
  });
});
