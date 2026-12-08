/**
 * Pure helpers behind composer prompt history (ArrowUp / ArrowDown recall). History is the user
 * rows already loaded in the agent's timeline; nothing is stored separately.
 */

import type { TimelineRow } from "../../timeline/row-model";

export type HistoryDirection = "up" | "down";

/**
 * User prompt texts, newest first. `rows` is in timeline order (oldest first). Image-only rows
 * (no text) are ignored; consecutive duplicates are collapsed into one entry.
 */
export function historyEntries(rows: readonly TimelineRow[]): string[] {
  const entries: string[] = [];
  let previous: string | undefined;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row === undefined || row.kind !== "user" || row.text.trim() === "") continue;
    if (row.text === previous) continue;
    entries.push(row.text);
    previous = row.text;
  }
  return entries;
}

/**
 * The next history position. `index` is the current entry (0 = newest) or `null` when not
 * browsing. "up" moves to an older entry and stays on the oldest; `null` when there is no history.
 * "down" moves to a newer entry; past the newest (or when not browsing) it returns `null`, which
 * means "leave browsing, restore the working text".
 */
export function nextHistoryIndex(
  index: number | null,
  direction: HistoryDirection,
  length: number,
): number | null {
  if (direction === "up") {
    if (length <= 0) return null;
    return index === null ? 0 : Math.min(index + 1, length - 1);
  }
  if (index === null || index <= 0) return null;
  return Math.min(index - 1, length - 1);
}

/**
 * Whether an arrow key should start/continue history instead of moving the caret: ArrowUp only
 * with a collapsed caret at offset 0 (or an empty draft), ArrowDown only with a collapsed caret
 * at the end of the text.
 */
export function shouldEnterHistory(
  text: string,
  selStart: number,
  selEnd: number,
  key: "ArrowUp" | "ArrowDown",
): boolean {
  if (selStart !== selEnd) return false;
  if (key === "ArrowUp") return text === "" || selStart === 0;
  return selStart === text.length;
}

/** An active recall: the entry shown, the text the user had before the first ArrowUp, and the
 *  exact text put in the composer (an edit makes the draft differ, which ends the recall). */
export interface HistoryBrowse {
  index: number;
  working: string;
  shown: string;
}

export type HistoryStep =
  | { kind: "none" }
  | { kind: "show"; text: string; browse: HistoryBrowse }
  | { kind: "restore"; text: string };

export interface HistoryStepInput {
  browse: HistoryBrowse | null;
  text: string;
  selStart: number;
  selEnd: number;
  key: "ArrowUp" | "ArrowDown";
  /** `historyEntries` of the loaded timeline: newest first. */
  entries: readonly string[];
}

/** The recall still counts only while the composer holds exactly what it put there. */
function activeBrowse(browse: HistoryBrowse | null, text: string): HistoryBrowse | null {
  return browse !== null && browse.shown === text ? browse : null;
}

/**
 * What one ArrowUp / ArrowDown does. Starting a recall follows `shouldEnterHistory`; once
 * recalling, ArrowUp continues from anywhere on the first line and ArrowDown from anywhere on the
 * last line (the caret sits at the end of a recalled prompt, not at offset 0), so a multi-line
 * prompt still scrolls its caret first. `none` leaves the key to the textarea.
 */
export function stepHistory(input: HistoryStepInput): HistoryStep {
  const { text, selStart, selEnd, key, entries } = input;
  const active = activeBrowse(input.browse, text);
  if (selStart !== selEnd) return { kind: "none" };
  if (key === "ArrowUp") {
    const allowed = active
      ? !text.slice(0, selStart).includes("\n")
      : shouldEnterHistory(text, selStart, selEnd, key);
    if (!allowed) return { kind: "none" };
    const index = nextHistoryIndex(active?.index ?? null, "up", entries.length);
    const shown = index === null ? undefined : entries[index];
    if (index === null || shown === undefined) return { kind: "none" };
    return {
      kind: "show",
      text: shown,
      browse: { index, working: active ? active.working : text, shown },
    };
  }
  if (!active || text.slice(selEnd).includes("\n")) return { kind: "none" };
  const index = nextHistoryIndex(active.index, "down", entries.length);
  if (index === null) return { kind: "restore", text: active.working };
  const shown = entries[index];
  if (shown === undefined) return { kind: "none" };
  return { kind: "show", text: shown, browse: { index, working: active.working, shown } };
}

/** The working text to put back when Esc ends a recall; `null` when not recalling. */
export function escapeHistory(browse: HistoryBrowse | null, text: string): string | null {
  return activeBrowse(browse, text)?.working ?? null;
}
