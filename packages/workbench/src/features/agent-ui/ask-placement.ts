/**
 * `placeTimedItems` — decides *where* in the transcript each timed item that is not a persisted row
 * renders: extension-UI dialog cards (sprint-068 follow-up: the real-`pi` ordering bug) and, since
 * sprint-171/task-003, notice rows. Every rule below was written for cards and holds for any item
 * that carries a time (`TimedItem.at`); "card" reads as "item".
 *
 * Tasks 005–007 appended every card after the last persisted row. That is right only while the
 * dialog is the newest thing on screen — which is all the mock provider can produce, since each
 * `#ui` recipe ends the turn on the dialog. Against a real extension the turn *continues*: the
 * tool call returns, the agent writes a reply, and those rows land after a card that chronologically
 * preceded them, so the answered question renders below the response that consumed it.
 *
 * ## The one invariant
 *
 * **Rows never move relative to each other.** Their array order is the source of truth (daemon
 * append order) and nothing here may permute it — this is an *insertion* of cards into a fixed row
 * sequence, never a sort of the union. A sort would be actively dangerous: `timestamp` is optional
 * on every row kind, and one `undefined` (→ `NaN` comparison) is enough to make a comparator
 * inconsistent and scramble the whole transcript. Both inputs are already correctly ordered — rows
 * by append, `askLayout` by the SDK's `createdAt`/`requestId` comparator — so this is a linear
 * two-list merge, not a re-derivation of either order.
 *
 * ## Placement rules
 *
 * - A card goes before the first row **provably newer** than it (`rowTime > createdAt`, strict, so
 *   equal-millisecond ties put the row first deterministically — no jitter across re-renders).
 * - A row with **no** timestamp can never be the row a card is placed before — it is skipped, not
 *   treated as time zero. If no row is provably newer (e.g. every timestamp absent on a transcript
 *   hydrated by a code path predating the field), every card lands at the end: exactly the pre-fix
 *   behaviour. The degenerate case degrades to the old one instead of collapsing to index 0. A card
 *   whose own `createdAt` is unusable degrades the same way.
 * - Row timestamps can legitimately go **backwards** — an optimistic user row is stamped from the
 *   *local* clock while every other row carries the daemon's, and the two hosts need not agree.
 *   No monotonic clamp is applied, because one would provably never change the result: stopping at
 *   the *first* row newer than the card makes the decision purely prefix-based, and a clamp can
 *   only raise floors at or after that stopping point. (Written, tested, and removed — the test
 *   `"non-monotonic row timestamps"` pins the behaviour the clamp was meant to provide.)
 * - The § 06 `"more"` marker carries no time of its own (`glued`); it stays immediately in front of
 *   the card it already precedes, so it travels with it.
 * - Asks and notices are two time-ordered lists; `mergeTimedLists` interleaves them (stable, the
 *   first list first on a tie, a glued item moving with the item it precedes) before placement, so
 *   `placeTimedItems` still sees one ordered list.
 */

import type { TimelineRow } from "../../timeline/row-model.js";

/** An item to place among the rows: timed (`at`, epoch ms or ISO string), or `glued` — no time of
 *  its own, it rides in front of the next item of its list. */
export type TimedItem<T> =
  | { kind: "timed"; at: number | string | undefined; value: T }
  | { kind: "glued"; value: T };

/** Epoch ms, or `null` when the value is absent/unparseable — matching `ask-list.ts`'s tolerance
 *  for the wire's `number | string` timestamps. */
function toEpochMs(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Two time-ordered lists as one, keeping both orders. A glued item stays in front of the timed item
 * after it; an item with no usable time sorts after every timed one (it lands at the end of the
 * rows, as `placeTimedItems` does for it alone).
 */
export function mergeTimedLists<T>(
  first: readonly TimedItem<T>[],
  second: readonly TimedItem<T>[],
): TimedItem<T>[] {
  const groups = (list: readonly TimedItem<T>[]) => {
    const out: { key: number; items: TimedItem<T>[] }[] = [];
    let pending: TimedItem<T>[] = [];
    for (const item of list) {
      pending.push(item);
      if (item.kind === "timed") {
        out.push({ key: toEpochMs(item.at) ?? Number.POSITIVE_INFINITY, items: pending });
        pending = [];
      }
    }
    if (pending.length > 0) out.push({ key: Number.POSITIVE_INFINITY, items: pending });
    return out;
  };
  const a = groups(first);
  const b = groups(second);
  const out: TimedItem<T>[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const left = a[i];
    const right = b[j];
    const takeLeft = left !== undefined && (right === undefined || left.key <= right.key);
    const group = takeLeft ? left : right;
    if (takeLeft) i++;
    else j++;
    if (group) out.push(...group.items);
  }
  return out;
}

/**
 * `rows` and `items` merged into one render sequence, preserving both input orders exactly.
 * Generic over the row/item wrappers so the caller keeps its own `ComposedItem` union — this module
 * decides ordering and nothing else.
 */
export function placeTimedItems<T>(
  rows: readonly TimelineRow[],
  items: readonly TimedItem<T>[],
  wrapRow: (row: TimelineRow) => T,
): T[] {
  if (items.length === 0) return rows.map(wrapRow);

  const out: T[] = [];
  let rowIndex = 0;

  const flushRowsBefore = (cardTime: number | null) => {
    while (rowIndex < rows.length) {
      const row = rows[rowIndex];
      if (row === undefined) break;
      // `null` cardTime means "no usable time" — flush everything and append (see the header's
      // degrade-to-append rule).
      if (cardTime !== null) {
        const rowTime = toEpochMs(row.timestamp);
        // Stop at the first row provably newer than the card. `>` (not `>=`) is what makes an
        // exact tie put the row first, deterministically.
        if (rowTime !== null && rowTime > cardTime) break;
      }
      out.push(wrapRow(row));
      rowIndex++;
    }
  };

  for (const item of items) {
    // A glued item has no identity in time — it rides in front of the next item, which is the one
    // that decides the position for both.
    if (item.kind === "glued") {
      out.push(item.value);
      continue;
    }
    // `items` is ordered by time, so `rowIndex` only moves forward across the whole loop — the
    // merge stays linear and a later item can never be placed before an earlier one.
    flushRowsBefore(toEpochMs(item.at));
    out.push(item.value);
  }

  for (; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    if (row !== undefined) out.push(wrapRow(row));
  }
  return out;
}
