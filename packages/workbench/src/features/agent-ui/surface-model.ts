/**
 * Pure helpers for retained extension surfaces (swe/features/extension-surfaces.md § Workbench):
 * status-bar chips and widget line cut. No React, no store.
 */

/** Longest chip text before it is ellipsised. */
export const STATUS_CHIP_MAX_CHARS = 24;
/** Most chips shown before the rest collapse into one `+N` chip. */
export const STATUS_CHIP_LIMIT = 4;
/** Widget lines shown before the "Show N more lines" toggle (Pi's TUI limit). */
export const WIDGET_LINE_LIMIT = 10;

export interface StatusEntry {
  surfaceKey: string;
  text: string;
}

export interface StatusChip {
  key: string;
  /** Text shown in the chip. */
  text: string;
  /** Full single-line text, for the tooltip. */
  title: string;
}

export interface StatusChipModel {
  chips: readonly StatusChip[];
  /** Present when more than `STATUS_CHIP_LIMIT` entries exist: the `+N` chip. */
  overflow: { text: string; title: string } | null;
}

/** Line breaks (and the whitespace around them) become one space; ends are trimmed. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** `text` cut to `max` characters with a trailing `…` when longer (counts code points). */
export function ellipsize(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join("")}…`;
}

/** Chips for the status bar: empty texts dropped, at most `STATUS_CHIP_LIMIT`, the rest in a `+N`
 *  chip whose title lists their full texts one per line. */
export function statusChipModel(entries: readonly StatusEntry[]): StatusChipModel {
  const lines = entries
    .map((e) => ({ key: e.surfaceKey, title: oneLine(e.text) }))
    .filter((e) => e.title !== "");
  const chips = lines
    .slice(0, STATUS_CHIP_LIMIT)
    .map((e) => ({ key: e.key, text: ellipsize(e.title, STATUS_CHIP_MAX_CHARS), title: e.title }));
  const rest = lines.slice(STATUS_CHIP_LIMIT);
  const overflow =
    rest.length === 0
      ? null
      : { text: `+${rest.length}`, title: rest.map((e) => e.title).join("\n") };
  return { chips, overflow };
}

export interface WidgetLineCut {
  shown: readonly string[];
  /** Lines hidden behind the toggle; 0 when everything is shown. */
  hidden: number;
}

/** First `WIDGET_LINE_LIMIT` lines unless `expanded`. */
export function widgetLineCut(lines: readonly string[], expanded: boolean): WidgetLineCut {
  if (expanded || lines.length <= WIDGET_LINE_LIMIT) return { shown: lines, hidden: 0 };
  return { shown: lines.slice(0, WIDGET_LINE_LIMIT), hidden: lines.length - WIDGET_LINE_LIMIT };
}
