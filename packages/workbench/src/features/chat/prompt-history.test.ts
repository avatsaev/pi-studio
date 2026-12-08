import { describe, expect, it } from "vitest";

import type { TimelineRow } from "../../timeline/row-model";

import {
  escapeHistory,
  historyEntries,
  nextHistoryIndex,
  shouldEnterHistory,
  stepHistory,
  type HistoryBrowse,
  type HistoryStep,
} from "./prompt-history";

const user = (id: string, text: string): TimelineRow => ({ kind: "user", id, text });

describe("historyEntries", () => {
  it("returns user texts newest first and skips other rows", () => {
    const rows: TimelineRow[] = [
      user("1", "a"),
      { kind: "assistant", id: "x", text: "reply", streaming: false },
      user("2", "b"),
      user("3", "c"),
    ];
    expect(historyEntries(rows)).toEqual(["c", "b", "a"]);
  });

  it("collapses consecutive duplicates only", () => {
    const rows = [user("1", "a"), user("2", "a"), user("3", "b"), user("4", "a")];
    expect(historyEntries(rows)).toEqual(["a", "b", "a"]);
  });

  it("ignores image-only rows", () => {
    const rows: TimelineRow[] = [
      user("1", "a"),
      { kind: "user", id: "2", text: "", images: [{ mimeType: "image/png", data: "x" }] },
    ];
    expect(historyEntries(rows)).toEqual(["a"]);
  });

  it("is empty without user rows", () => {
    expect(historyEntries([])).toEqual([]);
  });
});

describe("nextHistoryIndex", () => {
  it("does nothing with empty history", () => {
    expect(nextHistoryIndex(null, "up", 0)).toBeNull();
    expect(nextHistoryIndex(null, "down", 0)).toBeNull();
  });

  it("walks older on up and stays on the oldest", () => {
    expect(nextHistoryIndex(null, "up", 3)).toBe(0);
    expect(nextHistoryIndex(0, "up", 3)).toBe(1);
    expect(nextHistoryIndex(2, "up", 3)).toBe(2);
  });

  it("walks newer on down and leaves browsing past the newest", () => {
    expect(nextHistoryIndex(2, "down", 3)).toBe(1);
    expect(nextHistoryIndex(1, "down", 3)).toBe(0);
    expect(nextHistoryIndex(0, "down", 3)).toBeNull();
    expect(nextHistoryIndex(null, "down", 3)).toBeNull();
  });
});

describe("shouldEnterHistory", () => {
  it("ArrowUp enters on an empty draft or caret at 0", () => {
    expect(shouldEnterHistory("", 0, 0, "ArrowUp")).toBe(true);
    expect(shouldEnterHistory("abc", 0, 0, "ArrowUp")).toBe(true);
    expect(shouldEnterHistory("abc", 1, 1, "ArrowUp")).toBe(false);
  });

  it("ArrowUp on a multi-line draft only at offset 0", () => {
    expect(shouldEnterHistory("a\nb", 2, 2, "ArrowUp")).toBe(false);
    expect(shouldEnterHistory("a\nb", 0, 0, "ArrowUp")).toBe(true);
  });

  it("ArrowDown only at the end of the text", () => {
    expect(shouldEnterHistory("abc", 3, 3, "ArrowDown")).toBe(true);
    expect(shouldEnterHistory("abc", 1, 1, "ArrowDown")).toBe(false);
    expect(shouldEnterHistory("a\nb", 1, 1, "ArrowDown")).toBe(false);
    expect(shouldEnterHistory("", 0, 0, "ArrowDown")).toBe(true);
  });

  it("never enters with a non-collapsed selection", () => {
    expect(shouldEnterHistory("abc", 0, 3, "ArrowUp")).toBe(false);
    expect(shouldEnterHistory("abc", 0, 3, "ArrowDown")).toBe(false);
  });
});

function shown(step: HistoryStep): { text: string; browse: HistoryBrowse } {
  if (step.kind !== "show") throw new Error(`expected show, got ${step.kind}`);
  return step;
}

describe("stepHistory", () => {
  const entries = ["c", "b", "a"];
  const up = (browse: HistoryBrowse | null, text: string, caret = text.length): HistoryStep =>
    stepHistory({ browse, text, selStart: caret, selEnd: caret, key: "ArrowUp", entries });
  const down = (browse: HistoryBrowse | null, text: string, caret = text.length): HistoryStep =>
    stepHistory({ browse, text, selStart: caret, selEnd: caret, key: "ArrowDown", entries });

  it("recalls three prompts newest first from an empty draft, then back to the original", () => {
    const first = shown(up(null, ""));
    const second = shown(up(first.browse, first.text));
    const third = shown(up(second.browse, second.text));
    expect([first.text, second.text, third.text]).toEqual(["c", "b", "a"]);
    expect(shown(up(third.browse, third.text)).text).toBe("a");
    const back = shown(down(third.browse, third.text));
    expect(back.text).toBe("b");
    const newest = shown(down(back.browse, back.text));
    expect(newest.text).toBe("c");
    expect(down(newest.browse, newest.text)).toEqual({ kind: "restore", text: "" });
  });

  it("stashes a typed draft as the working text, entering only at caret 0", () => {
    expect(up(null, "draft")).toEqual({ kind: "none" });
    const step = shown(up(null, "draft", 0));
    expect(step.browse.working).toBe("draft");
  });

  it("does nothing without history or when not browsing on ArrowDown", () => {
    expect(
      stepHistory({ browse: null, text: "", selStart: 0, selEnd: 0, key: "ArrowUp", entries: [] }),
    ).toEqual({ kind: "none" });
    expect(down(null, "x")).toEqual({ kind: "none" });
  });

  it("an edited recall is no longer browsing", () => {
    const first = shown(up(null, ""));
    expect(down(first.browse, `${first.text}!`)).toEqual({ kind: "none" });
    expect(up(first.browse, `${first.text}!`, 0).kind).toBe("show");
    expect(shown(up(first.browse, `${first.text}!`, 0)).browse.working).toBe("c!");
  });

  it("moves the caret inside a multi-line recalled prompt before continuing", () => {
    const multi = { index: 0, working: "", shown: "l1\nl2" };
    expect(up(multi, "l1\nl2")).toEqual({ kind: "none" });
    expect(up(multi, "l1\nl2", 1).kind).toBe("show");
    expect(down(multi, "l1\nl2", 1)).toEqual({ kind: "none" });
  });

  it("ignores a non-collapsed selection", () => {
    expect(
      stepHistory({ browse: null, text: "", selStart: 0, selEnd: 1, key: "ArrowUp", entries }),
    ).toEqual({ kind: "none" });
  });
});

describe("escapeHistory", () => {
  it("returns the working text only while the recall is untouched", () => {
    const browse = { index: 0, working: "mine", shown: "c" };
    expect(escapeHistory(browse, "c")).toBe("mine");
    expect(escapeHistory(browse, "c!")).toBeNull();
    expect(escapeHistory(null, "c")).toBeNull();
  });
});
