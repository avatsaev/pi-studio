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
