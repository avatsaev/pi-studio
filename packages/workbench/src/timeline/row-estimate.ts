/**
 * What the virtualised timeline assumes a row is high until it has been measured, pure so it is
 * tested without a DOM.
 *
 * The guess matters in one place: scrolling up through rows nobody has seen. Each one above the view
 * is measured when it mounts, and the difference to the guess is a correction to the scroll position
 * (`features/chat/deferred-scroll.ts`); a flat guess is far from most rows, a guess by kind and text
 * length lands within a line or two. Numbers were fitted to measured rows (assistant text:
 * `ASSISTANT_CHROME_PX` + a line per `CHARS_PER_PX` of width; a folded tool call and a short user
 * message at their measured heights) and only need to be close, never exact.
 */

import type { TimelineRow } from "./row-model.js";

/** Width the numbers were measured at when the real one is unknown (a tab that is not shown). */
const DEFAULT_WIDTH_PX = 712;
/** Characters of prose per pixel of row width (72 characters at 712 px). */
const CHARS_PER_PX = 0.101;
const LINE_PX = 22.5;
/** Meta line, rail and gap under a row, around its text. */
const ASSISTANT_CHROME_PX = 27;
const USER_CHROME_PX = 48;
const TOOL_PX = 68;
/** Header plus the three-line preview of a folded thought. */
const REASONING_PX = 100;
const ERROR_CHROME_PX = 48;
const SYSTEM_PX = 40;
const CUSTOM_PX = 70;
const COMPACTION_PX = 100;
/** A long message is estimated by its first lines only: past this the guess cannot be right anyway. */
const MAX_LINES = 200;

/** Lines `text` wraps to at `width`: every source line is at least one, a blank one counts half. */
export function estimateTextLines(text: string, width: number): number {
  const perLine = Math.max(16, Math.floor(width * CHARS_PER_PX));
  let lines = 0;
  for (const line of text.split("\n")) {
    lines += line.trim() === "" ? 0.5 : Math.ceil(line.length / perLine);
    if (lines >= MAX_LINES) return MAX_LINES;
  }
  return Math.max(1, lines);
}

/** The estimated height in px of `row` in a timeline `widthPx` wide (`0` when unknown). */
export function estimateRowHeight(row: TimelineRow, widthPx: number): number {
  const width = widthPx > 0 ? widthPx : DEFAULT_WIDTH_PX;
  switch (row.kind) {
    case "user":
      return USER_CHROME_PX + LINE_PX * estimateTextLines(row.text, width);
    case "assistant":
      return ASSISTANT_CHROME_PX + LINE_PX * estimateTextLines(row.text, width);
    case "error":
      return ERROR_CHROME_PX + LINE_PX * estimateTextLines(row.text, width);
    case "reasoning":
      return REASONING_PX;
    case "tool":
      return TOOL_PX;
    case "system":
      return SYSTEM_PX;
    case "custom":
      return CUSTOM_PX;
    case "compaction":
      return COMPACTION_PX;
  }
}
