import { describe, expect, it } from "vitest";
import { applyFolds, defaultOpen, type FoldInput } from "./row-folding.js";

type Row = FoldInput & { id: string };

function tool(id: string, status: Row["status"], isNewest = false): Row {
  return { id, kind: "tool", status, isNewest };
}

function thinking(id: string, streaming: boolean, isNewest = false): Row {
  return { id, kind: "reasoning", streaming, isNewest };
}

describe("defaultOpen", () => {
  it.each([
    ["running", true],
    ["error", true],
    ["canceled", true],
    ["completed", false],
  ] as const)("a %s tool call that is not the newest item opens: %s", (status, open) => {
    expect(defaultOpen({ kind: "tool", status, isNewest: false })).toBe(open);
  });

  it.each(["running", "error", "canceled", "completed"] as const)(
    "a %s tool call that is the newest item is open",
    (status) => {
      expect(defaultOpen({ kind: "tool", status, isNewest: true })).toBe(true);
    },
  );

  it("a streaming thinking row is open, a finished one only while newest", () => {
    expect(defaultOpen({ kind: "reasoning", streaming: true, isNewest: false })).toBe(true);
    expect(defaultOpen({ kind: "reasoning", streaming: false, isNewest: false })).toBe(false);
    expect(defaultOpen({ kind: "reasoning", streaming: false, isNewest: true })).toBe(true);
  });
});

describe("applyFolds — pinned", () => {
  it("takes defaultOpen for every row, folding the one that stopped being newest", () => {
    const before = applyFolds(new Map(), [tool("a", "completed", true)], true);
    expect(before.get("a")).toBe(true);
    const after = applyFolds(before, [tool("a", "completed"), thinking("b", false, true)], true);
    expect(after.get("a")).toBe(false);
    expect(after.get("b")).toBe(true);
  });

  it("keeps failed and canceled calls open whatever follows", () => {
    const rows = [tool("a", "error"), tool("b", "canceled"), tool("c", "completed", true)];
    const folds = applyFolds(new Map(), rows, true);
    expect([...folds.entries()]).toEqual([
      ["a", true],
      ["b", true],
      ["c", true],
    ]);
  });
});

describe("applyFolds — not pinned", () => {
  it("a completed call that stops being newest keeps true", () => {
    const prev = applyFolds(new Map(), [tool("a", "completed", true)], false);
    const next = applyFolds(prev, [tool("a", "completed"), tool("b", "running", true)], false);
    expect(next.get("a")).toBe(true);
    expect(next.get("b")).toBe(true);
  });

  it("a new running call opens at once", () => {
    const prev = applyFolds(new Map(), [tool("a", "completed", true)], false);
    const next = applyFolds(prev, [tool("a", "completed"), tool("b", "running", true)], false);
    expect(next.get("b")).toBe(true);
  });

  it("a row first seen while scrolled away takes its default", () => {
    const next = applyFolds(
      new Map(),
      [tool("old", "completed"), tool("new", "completed", true)],
      false,
    );
    expect(next.get("old")).toBe(false);
    expect(next.get("new")).toBe(true);
  });

  it("a folded row stays folded, and opens when its default opens it", () => {
    const prev = new Map([["a", false]]);
    expect(applyFolds(prev, [tool("a", "completed")], false)).toBe(prev);
    expect(applyFolds(prev, [tool("a", "error")], false).get("a")).toBe(true);
    expect(applyFolds(prev, [thinking("a", true)], false).get("a")).toBe(true);
  });

  it("re-pinning recomputes every value from defaultOpen", () => {
    const rows = [tool("a", "completed"), thinking("b", false), tool("c", "completed", true)];
    const unpinned = applyFolds(
      new Map([
        ["a", true],
        ["b", true],
        ["c", true],
      ]),
      rows,
      false,
    );
    expect([...unpinned.values()]).toEqual([true, true, true]);
    const pinned = applyFolds(unpinned, rows, true);
    expect([...pinned.entries()]).toEqual([
      ["a", false],
      ["b", false],
      ["c", true],
    ]);
  });
});

describe("applyFolds — identity", () => {
  it("returns the same map instance when nothing changed", () => {
    const rows = [tool("a", "completed"), tool("b", "running", true)];
    const first = applyFolds(new Map(), rows, true);
    expect(applyFolds(first, rows, true)).toBe(first);
    expect(applyFolds(first, rows, false)).toBe(first);
  });

  it("drops rows that are gone", () => {
    const first = applyFolds(new Map(), [tool("a", "completed"), tool("b", "running", true)], true);
    const next = applyFolds(first, [tool("b", "running", true)], true);
    expect([...next.keys()]).toEqual(["b"]);
  });
});
