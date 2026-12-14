import { describe, expect, it } from "vitest";
import {
  click,
  EMPTY_SELECTION,
  focusFolder,
  forget,
  prune,
  selectable,
  selectAll,
  selectedInOrder,
  topmost,
  type SelectionState,
} from "./explorer-selection.js";
import type { TreeRow } from "./file-tree.js";

const root: TreeRow = { kind: "directory", path: "/p", name: "p", depth: 0, expanded: true };
const f = (path: string, depth = 1): TreeRow => ({
  kind: "file",
  path,
  name: path.split("/").pop() ?? path,
  depth,
});
const rows: TreeRow[] = [
  root,
  { kind: "directory", path: "/p/a", name: "a", depth: 1, expanded: true },
  f("/p/a/x", 2),
  { kind: "loading", path: "/p/b", depth: 2 },
  f("/p/c"),
  f("/p/d"),
];
const none = { toggle: false, shift: false };
const sel = (paths: string[], anchor: string | null, focus = anchor): SelectionState => ({
  selection: new Set(paths),
  anchor,
  focus,
});

describe("selectable", () => {
  it("excludes root and non-entry rows", () => {
    expect(selectable(root)).toBe(false);
    expect(selectable(rows[3] as TreeRow)).toBe(false);
    expect(
      selectable({
        kind: "draft",
        path: "/p::draft",
        depth: 1,
        draftKind: "file",
        parentPath: "/p",
      }),
    ).toBe(false);
    expect(
      selectable({ kind: "rename", path: "/p/c", depth: 1, name: "c", isDirectory: false }),
    ).toBe(false);
    expect(selectable(f("/p/c"))).toBe(true);
  });
});

describe("click", () => {
  it("plain click resets to one row", () => {
    const s = click(sel(["/p/c", "/p/d"], "/p/c"), f("/p/d"), none, rows);
    expect([...s.selection]).toEqual(["/p/d"]);
    expect(s.anchor).toBe("/p/d");
  });
  it("toggle flips and moves anchor", () => {
    const a = click(sel(["/p/c"], "/p/c"), f("/p/d"), { toggle: true, shift: false }, rows);
    expect([...a.selection]).toEqual(["/p/c", "/p/d"]);
    expect(a.anchor).toBe("/p/d");
    const b = click(a, f("/p/c"), { toggle: true, shift: false }, rows);
    expect([...b.selection]).toEqual(["/p/d"]);
    expect(b.anchor).toBe("/p/c");
  });
  it("shift selects visible range, skipping unselectable rows, keeping anchor", () => {
    const s = click(sel(["/p/a"], "/p/a"), f("/p/d"), { toggle: false, shift: true }, rows);
    expect([...s.selection]).toEqual(["/p/a", "/p/a/x", "/p/c", "/p/d"]);
    expect(s.anchor).toBe("/p/a");
    expect(s.focus).toBe("/p/d");
  });
  it("shift works backwards", () => {
    const s = click(sel(["/p/d"], "/p/d"), f("/p/c"), { toggle: false, shift: true }, rows);
    expect([...s.selection].toSorted()).toEqual(["/p/c", "/p/d"]);
  });
  it("shift with a missing anchor acts as a plain click", () => {
    const s = click(sel(["/p/gone"], "/p/gone"), f("/p/c"), { toggle: false, shift: true }, rows);
    expect([...s.selection]).toEqual(["/p/c"]);
    expect(s.anchor).toBe("/p/c");
  });
  it("clicking the root clears selection but focuses it; loading rows are ignored", () => {
    const start = sel(["/p/c"], "/p/c");
    const r = click(start, root, none, rows);
    expect(r.selection.size).toBe(0);
    expect(r.focus).toBe("/p");
    expect(click(start, rows[3] as TreeRow, none, rows)).toBe(start);
  });
});

describe("selectAll / prune", () => {
  it("selectAll takes selectable visible rows only", () => {
    expect([...selectAll(EMPTY_SELECTION, rows).selection]).toEqual([
      "/p/a",
      "/p/a/x",
      "/p/c",
      "/p/d",
    ]);
  });
  it("prune drops hidden paths and a hidden anchor", () => {
    const visible = rows.filter((r) => r.path !== "/p/a/x" && r.path !== "/p/c");
    const s = prune(sel(["/p/a/x", "/p/d"], "/p/a/x", "/p/d"), visible);
    expect([...s.selection]).toEqual(["/p/d"]);
    expect(s.anchor).toBeNull();
    expect(s.focus).toBe("/p/d");
  });
  it("prune returns the same state when nothing changes", () => {
    const s = sel(["/p/d"], "/p/d");
    expect(prune(s, rows)).toBe(s);
  });
});

describe("topmost", () => {
  it("removes descendants of selected folders, not prefix lookalikes", () => {
    expect(topmost(["/p/a", "/p/a/x", "/p/ab", "/p/c"])).toEqual(["/p/a", "/p/ab", "/p/c"]);
  });
});

describe("forget", () => {
  it("removes deleted paths and their descendants, drops a deleted anchor, refocuses", () => {
    const s = forget(sel(["/p/a", "/p/a/x", "/p/c"], "/p/a", "/p/a/x"), ["/p/a"], "/p");
    expect([...s.selection]).toEqual(["/p/c"]);
    expect(s.anchor).toBeNull();
    expect(s.focus).toBe("/p");
  });
  it("keeps an anchor that survives", () => {
    const s = forget(sel(["/p/a", "/p/c"], "/p/c"), ["/p/a"], "/p");
    expect(s.anchor).toBe("/p/c");
  });
});

describe("selectedInOrder", () => {
  it("lists selected paths in visible row order, not insertion order", () => {
    expect(selectedInOrder(sel(["/p/d", "/p/a", "/p/gone"], "/p/d"), rows)).toEqual([
      "/p/a",
      "/p/d",
    ]);
  });
});

describe("focusFolder", () => {
  it("is the directory itself, a file's parent, else the root", () => {
    expect(focusFolder("/p/a", rows, "/p")).toBe("/p/a");
    expect(focusFolder("/p/a/x", rows, "/p")).toBe("/p/a");
    expect(focusFolder("/p/c", rows, "/p")).toBe("/p");
    expect(focusFolder("/p", rows, "/p")).toBe("/p");
    expect(focusFolder(null, rows, "/p")).toBe("/p");
    expect(focusFolder("/p/vanished", rows, "/p")).toBe("/p");
  });
});
