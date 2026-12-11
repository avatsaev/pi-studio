import { describe, expect, it } from "vitest";
import { estimateRowHeight, estimateTextLines } from "./row-estimate.js";
import type { TimelineRow } from "./row-model.js";

const assistant = (text: string): TimelineRow => ({
  kind: "assistant",
  id: "a",
  text,
  streaming: false,
});

describe("estimateRowHeight", () => {
  // Heights measured in a 712 px wide timeline: text length -> height.
  it.each([
    [92, 72],
    [160, 94],
    [228, 117],
    [296, 139],
    [364, 162],
    [432, 162],
    [500, 184],
    [568, 207],
    [636, 229],
  ])("estimates an assistant message of %i characters near its measured %i px", (len, measured) => {
    const estimate = estimateRowHeight(assistant("x".repeat(len)), 712);
    expect(Math.abs(estimate - measured)).toBeLessThanOrEqual(23);
  });

  it("grows with the text and shrinks with a wider timeline", () => {
    const text = "word ".repeat(200);
    expect(estimateRowHeight(assistant(text), 712)).toBeGreaterThan(
      estimateRowHeight(assistant("short"), 712),
    );
    expect(estimateRowHeight(assistant(text), 1400)).toBeLessThan(
      estimateRowHeight(assistant(text), 500),
    );
  });

  it("uses the default width while the timeline has none (a tab that is not shown)", () => {
    expect(estimateRowHeight(assistant("x".repeat(400)), 0)).toBe(
      estimateRowHeight(assistant("x".repeat(400)), 712),
    );
  });

  it("estimates a folded tool call at one header line, not a message", () => {
    const tool: TimelineRow = {
      kind: "tool",
      id: "t",
      callId: "c",
      tool: { kind: "shell", command: "ls" } as never,
      status: "completed",
    };
    expect(estimateRowHeight(tool, 712)).toBeLessThan(
      estimateRowHeight(assistant("x".repeat(300)), 712),
    );
  });

  it("estimates one row again when the timeline's width changes", () => {
    const row = assistant("word ".repeat(200));
    const narrow = estimateRowHeight(row, 500);
    expect(estimateRowHeight(row, 1400)).toBeLessThan(narrow);
    expect(estimateRowHeight(row, 500)).toBe(narrow);
  });
});

describe("estimateTextLines", () => {
  it("counts a line per source line and half a line for a blank one", () => {
    expect(estimateTextLines("a\nb\n\nc", 712)).toBe(3.5);
  });

  it("stops counting at a bound, so a huge message costs a bounded estimate", () => {
    expect(estimateTextLines("x\n".repeat(100_000), 712)).toBe(200);
  });

  it("counts the blank line after a trailing line break and lines of spaces as half lines", () => {
    expect(estimateTextLines("a\n", 712)).toBe(1.5);
    expect(estimateTextLines("a\n \t\r\nb", 712)).toBe(2.5);
    expect(estimateTextLines("", 712)).toBe(1);
  });
});
