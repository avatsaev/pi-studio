/**
 * Pure multi-selection model for the explorer. State lives in `explorer-store`; these functions
 * take and return plain values so every rule is unit-testable without a DOM.
 */

import { dirOf } from "../../lib/paths.js";
import type { TreeRow } from "./file-tree.js";

export interface SelectionState {
  selection: Set<string>;
  /** Fixed end of a Shift+click range. */
  anchor: string | null;
  /** Last clicked row. */
  focus: string | null;
}

export interface ClickModifiers {
  /** Ctrl on Windows/Linux, Cmd on macOS. */
  toggle: boolean;
  shift: boolean;
}

export const EMPTY_SELECTION: SelectionState = {
  selection: new Set<string>(),
  anchor: null,
  focus: null,
};

/** File and directory rows other than the root (depth 0) can be selected. */
export function selectable(row: TreeRow): boolean {
  return (row.kind === "file" || row.kind === "directory") && row.depth > 0;
}

function indexOfPath(rows: readonly TreeRow[], path: string | null): number {
  if (path === null) return -1;
  return rows.findIndex((r) => selectable(r) && r.path === path);
}

/** Selection state after clicking `row`; `rows` is the visible, ordered row list. */
export function click(
  state: SelectionState,
  row: TreeRow,
  mods: ClickModifiers,
  rows: readonly TreeRow[],
): SelectionState {
  if (row.kind !== "file" && row.kind !== "directory") return state;
  if (!selectable(row)) {
    return { selection: new Set(), anchor: null, focus: row.path };
  }
  if (mods.toggle) {
    const selection = new Set(state.selection);
    if (!selection.delete(row.path)) selection.add(row.path);
    return { selection, anchor: row.path, focus: row.path };
  }
  if (mods.shift) {
    const from = indexOfPath(rows, state.anchor);
    const to = indexOfPath(rows, row.path);
    if (from >= 0 && to >= 0) {
      const [lo, hi] = from <= to ? [from, to] : [to, from];
      const selection = new Set<string>();
      for (let i = lo; i <= hi; i++) {
        const r = rows[i];
        if (r && selectable(r)) selection.add(r.path);
      }
      return { selection, anchor: state.anchor, focus: row.path };
    }
  }
  return { selection: new Set([row.path]), anchor: row.path, focus: row.path };
}

/** Every selectable visible row; anchor and focus are kept. */
export function selectAll(state: SelectionState, rows: readonly TreeRow[]): SelectionState {
  const selection = new Set<string>();
  for (const r of rows) if (selectable(r)) selection.add(r.path);
  return { ...state, selection };
}

/** Drop paths that are no longer visible (deleted, or under a collapsed folder). */
export function prune(state: SelectionState, rows: readonly TreeRow[]): SelectionState {
  const visible = new Set<string>();
  for (const r of rows) if (selectable(r)) visible.add(r.path);
  let changed = false;
  const selection = new Set<string>();
  for (const p of state.selection) {
    if (visible.has(p)) selection.add(p);
    else changed = true;
  }
  const anchor = state.anchor !== null && visible.has(state.anchor) ? state.anchor : null;
  if (anchor !== state.anchor) changed = true;
  return changed ? { selection, anchor, focus: state.focus } : state;
}

/** Remove deleted `paths` (and everything under them) from the selection; focus moves to `focusDir`. */
export function forget(
  state: SelectionState,
  paths: readonly string[],
  focusDir: string,
): SelectionState {
  const gone = (p: string): boolean => paths.some((d) => p === d || p.startsWith(`${d}/`));
  return {
    selection: new Set([...state.selection].filter((p) => !gone(p))),
    anchor: state.anchor !== null && gone(state.anchor) ? null : state.anchor,
    focus: focusDir,
  };
}

/** The selected paths in visible row order (selected paths that are not visible are dropped). */
export function selectedInOrder(state: SelectionState, rows: readonly TreeRow[]): string[] {
  const out: string[] = [];
  for (const r of rows) if (selectable(r) && state.selection.has(r.path)) out.push(r.path);
  return out;
}

/**
 * The folder the focused row stands for: a directory row is itself, a file row its parent. Falls
 * back to `rootPath` when nothing is focused or the focused row is not in `rows`. Target of New
 * File / New Folder and of keyboard paste.
 */
export function focusFolder(
  focus: string | null,
  rows: readonly TreeRow[],
  rootPath: string,
): string {
  if (focus === null) return rootPath;
  const row = rows.find((r) => (r.kind === "file" || r.kind === "directory") && r.path === focus);
  if (!row) return rootPath;
  return row.kind === "directory" ? row.path : dirOf(row.path);
}

/** The selection minus any path whose ancestor is also selected, in input order. */
export function topmost(paths: Iterable<string>): string[] {
  const all = [...paths];
  const set = new Set(all);
  return all.filter((p) => {
    for (let i = p.lastIndexOf("/"); i > 0; i = p.lastIndexOf("/", i - 1)) {
      if (set.has(p.slice(0, i))) return false;
    }
    return true;
  });
}
