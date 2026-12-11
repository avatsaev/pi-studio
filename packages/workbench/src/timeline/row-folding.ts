/**
 * The fold rule for tool and thinking rows (swe/features/timeline-row-folding.md), pure so it is
 * tested without a DOM.
 *
 * A row is open by default while it is live (a running or streaming row), when it needs attention
 * (a failed or canceled call) or while it is the newest thing the timeline renders; it folds once
 * anything appears below it. The decision depends on nothing but the row's status and position, so
 * a reload shows the same result as the live view.
 *
 * `applyFolds` turns that rule into the timeline's fold-state map. The timeline owns the map (not the
 * rows) so a virtualised row that unmounts and mounts again comes back in its applied state, and
 * applies it with the reader's position in mind: **nothing folds under the reader's eyes** — while the
 * view is not pinned to the bottom a row that stops being newest keeps its state, and the folds land
 * when the view is pinned again.
 *
 * `FoldState` is everything the timeline knows about its folds (the applied defaults, the calls its
 * dwell holds closed and the reader's own choices), `syncFolds` / `releaseHeld` / `setFoldOverride`
 * are its only transitions and `resolveFold` is what one row shows. `features/chat/use-row-folds.ts`
 * holds the state and hands it to the rows.
 */

import type { ToolCallStatus } from "./row-model.js";

export interface FoldInput {
  kind: "tool" | "reasoning" | "custom";
  /** Tool rows. */
  status?: ToolCallStatus;
  /** Reasoning rows. */
  streaming?: boolean;
  /** No composed item (row, dialog card, notice) is rendered after this one. */
  isNewest: boolean;
}

/** Whether the row is open unless the reader toggled it by hand. */
export function defaultOpen(row: FoldInput): boolean {
  if (row.isNewest) return true;
  // A markup custom row (swe/features/custom-message-rows.md, C3) has no status: it is open only
  // while newest, so it never falls through to the tool-status rule below.
  if (row.kind === "custom") return false;
  if (row.kind === "reasoning") return row.streaming === true;
  return row.status !== "completed";
}

/**
 * The fold-state map after `rows` changed or `pinned` flipped: row id → applied default.
 *
 * - `pinned`: every value is `defaultOpen`.
 * - not pinned: a row whose default opens it opens, a row with no earlier value takes its default,
 *   every other row keeps its earlier value.
 *
 * Rows that are gone are dropped. Returns `prev` itself when nothing changed, so a caller can skip
 * a render.
 */
export function applyFolds(
  prev: ReadonlyMap<string, boolean>,
  rows: readonly (FoldInput & { id: string })[],
  pinned: boolean,
): ReadonlyMap<string, boolean> {
  const next = new Map<string, boolean>();
  let changed = prev.size !== rows.length;
  for (const row of rows) {
    const open = defaultOpen(row);
    const before = prev.get(row.id);
    const value = pinned || open || before === undefined ? open : before;
    next.set(row.id, value);
    if (before !== value) changed = true;
  }
  return changed ? next : prev;
}

/**
 * Tool calls that just appeared at the tail: no value in `prev`, and running or the newest item. The
 * timeline holds these to their header for a moment (its dwell), so a burst of quick calls never
 * opens one. A failed or canceled call is never held, and neither is a row an older page brings in.
 */
export function appendedToolRows(
  prev: ReadonlyMap<string, boolean>,
  rows: readonly (FoldInput & { id: string })[],
): string[] {
  return rows
    .filter(
      (row) =>
        row.kind === "tool" &&
        !prev.has(row.id) &&
        (row.status === "running" || (row.status === "completed" && row.isNewest)),
    )
    .map((row) => row.id);
}

/** How long no new tool call must appear before the ones held to their header open (the dwell). */
export const DWELL_MS = 250;

/** The fold state of one timeline. Every transition returns the same object when nothing changed. */
export interface FoldState {
  /** Row id → applied default (`applyFolds`). */
  applied: ReadonlyMap<string, boolean>;
  /** Tool calls held to their header while a burst of calls lasts (the dwell). */
  held: ReadonlySet<string>;
  /** Row id → what the reader chose by hand. It wins over the default and the dwell. */
  overrides: ReadonlyMap<string, boolean>;
  /** The conversation's loaded rows have been applied. Rows applied before that are never held. */
  primed: boolean;
}

const NONE_HELD: ReadonlySet<string> = new Set();

export const EMPTY_FOLD_STATE: FoldState = {
  applied: new Map(),
  held: NONE_HELD,
  overrides: new Map(),
  primed: false,
};

/** `overrides` without the rows that are gone; the same map when every row is still there. */
function keptOverrides(
  overrides: ReadonlyMap<string, boolean>,
  applied: ReadonlyMap<string, boolean>,
): ReadonlyMap<string, boolean> {
  let kept: Map<string, boolean> | null = null;
  for (const id of overrides.keys()) {
    if (!applied.has(id)) (kept ??= new Map(overrides)).delete(id);
  }
  return kept ?? overrides;
}

/**
 * The state after `rows` changed, `pinned` flipped or the conversation loaded (`loaded`: its window
 * holds a snapshot). Tool calls that appear at the tail of a loaded conversation join `held`; the
 * rows of the load itself (a restored conversation) never do. Choices for rows that are gone go.
 */
export function syncFolds(
  state: FoldState,
  rows: readonly (FoldInput & { id: string })[],
  pinned: boolean,
  loaded: boolean,
): FoldState {
  const applied = applyFolds(state.applied, rows, pinned);
  const primed = state.primed || loaded;
  if (applied === state.applied && primed === state.primed) return state;
  const appended = state.primed ? appendedToolRows(state.applied, rows) : [];
  return {
    applied,
    held: appended.length > 0 ? new Set([...state.held, ...appended]) : state.held,
    overrides: keptOverrides(state.overrides, applied),
    primed,
  };
}

/** The dwell ended: every held call takes its default. */
export function releaseHeld(state: FoldState): FoldState {
  return state.held.size === 0 ? state : { ...state, held: NONE_HELD };
}

/** The reader opened or closed row `id` by hand. */
export function setFoldOverride(state: FoldState, id: string, open: boolean): FoldState {
  if (state.overrides.get(id) === open) return state;
  return { ...state, overrides: new Map(state.overrides).set(id, open) };
}

/** What one row shows. */
export interface RowFold {
  /** The reader's choice, else the applied default unless the dwell holds the row. */
  open: boolean;
  /** The reader chose `open` by hand. */
  decidedByUser: boolean;
  /** The dwell holds the row to its header (a choice by hand still opens it). */
  held: boolean;
}

export function resolveFold(state: FoldState, id: string): RowFold {
  const override = state.overrides.get(id);
  const held = state.held.has(id);
  return {
    open: override ?? ((state.applied.get(id) ?? false) && !held),
    decidedByUser: override !== undefined,
    held,
  };
}
