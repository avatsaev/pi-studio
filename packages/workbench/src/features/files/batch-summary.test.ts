import { describe, expect, it } from "vitest";
import { deleteConfirmText, formatFailures, summarizeBatch } from "./batch-summary.js";

const done = (...names: string[]) =>
  names.map((n) => ({ source: `/p/${n}`, destination: `/p/d/${n}` }));
const fail = (name: string, message: string) => ({ source: `/p/${name}`, message });

describe("summarizeBatch", () => {
  it("names a single item and counts several", () => {
    const one = { done: done("a.txt"), failures: [], closedDiffs: 0 };
    expect(summarizeBatch({ kind: "move", result: one, targetName: "d" }).text).toBe(
      "Moved a.txt to d",
    );
    const three = { done: done("a", "b", "c"), failures: [], closedDiffs: 0 };
    expect(summarizeBatch({ kind: "copy", result: three, targetName: "d" })).toEqual({
      text: "Copied 3 items to d",
      error: false,
    });
    expect(summarizeBatch({ kind: "delete", result: three, targetName: "" }).text).toBe(
      "Deleted 3 items",
    );
  });
  it("reports partial failure as an error and appends closed diff tabs", () => {
    const res = { done: done("a", "b"), failures: [fail("c", "x")], closedDiffs: 1 };
    expect(summarizeBatch({ kind: "move", result: res, targetName: "d" })).toEqual({
      text: "Moved 2 of 3 items to d — closed 1 diff tab — 1 failed",
      error: true,
    });
  });
  it("reports total failure", () => {
    const res = { done: [], failures: [fail("a", "x"), fail("b", "y")], closedDiffs: 0 };
    expect(summarizeBatch({ kind: "copy", result: res, targetName: "d" })).toEqual({
      text: "Failed to copy 2 items",
      error: true,
    });
  });
});

describe("formatFailures", () => {
  it("lists up to five names with messages, then the rest as a count", () => {
    const failures = ["a", "b", "c", "d", "e", "f", "g"].map((n) => fail(n, `no ${n}`));
    expect(formatFailures("move", failures)).toBe(
      [
        "Failed to move 7 items:",
        "a: no a",
        "b: no b",
        "c: no c",
        "d: no d",
        "e: no e",
        "and 2 more",
      ].join("\n"),
    );
  });
});

describe("deleteConfirmText", () => {
  it("keeps today's wording for one item", () => {
    expect(deleteConfirmText([{ name: "src", isDirectory: true }])).toBe(
      'Permanently delete this folder (and everything inside it)? "src" — this cannot be undone.',
    );
    expect(deleteConfirmText([{ name: "a.ts", isDirectory: false }])).toBe(
      'Permanently delete this file? "a.ts" — this cannot be undone.',
    );
  });
  it("asks once with a count and names for several", () => {
    const entries = ["a", "b", "c", "d", "e", "f"].map((name) => ({ name, isDirectory: false }));
    expect(deleteConfirmText(entries)).toBe(
      "Permanently delete 6 items? This cannot be undone.\n\na\nb\nc\nd\ne\nand 1 more",
    );
  });
});
