/**
 * Pure layout model for an extension tool call's arguments (swe/features/extension-tool-calls.md
 * § Arguments field list) and the header's argument preview. `ToolArguments.tsx` only renders what
 * this module decides. Field names are verbatim; values follow the table in the spec.
 */

import type { ArgumentsCut } from "@av-pi-studio/protocol";

/** Lines of a multi-line text value shown before "Show all (N lines)". */
export const ARG_LINE_LIMIT = 8;
/** Items of a primitive array shown before "and N more". */
export const ARG_ITEM_LIMIT = 8;
/** Group levels below the top-level list; deeper values become one line of compact JSON. */
export const ARG_MAX_GROUP_DEPTH = 2;
/** Characters of compact JSON kept for a value deeper than `ARG_MAX_GROUP_DEPTH`. */
export const ARG_COMPACT_MAX_CHARS = 80;
/** Longest header preview before the CSS ellipsis takes over (keeps a huge value out of the DOM). */
export const ARG_PREVIEW_MAX_CHARS = 200;

export type ArgBody =
  /** Text without line breaks: one line, ellipsised by CSS; `text` is also the tooltip. */
  | { kind: "text"; text: string }
  /** Text with line breaks: all lines; the renderer cuts at `ARG_LINE_LIMIT`. */
  | { kind: "block"; lines: readonly string[] }
  /** Number or boolean, shown as is. */
  | { kind: "scalar"; text: string }
  | { kind: "null" }
  /** Array of text, numbers or booleans: all items; the renderer cuts at `ARG_ITEM_LIMIT`. */
  | { kind: "list"; items: readonly string[] }
  /** Object, or array holding objects: an indented sub-list. */
  | { kind: "group"; fields: readonly ArgField[] }
  /** Deeper than the group limit: compact JSON cut at `ARG_COMPACT_MAX_CHARS`; `full` is the tooltip. */
  | { kind: "compact"; text: string; full: string }
  /** `{}` or `[]`. */
  | { kind: "empty"; text: "{}" | "[]" };

export type ArgValue = ArgBody & {
  /** Warning notes from `argumentsCut` for this exact value, in order. */
  notes: readonly string[];
};

export interface ArgField {
  /** Verbatim key (`[i]` for array items); `null` for a bare, unnamed value. */
  name: string | null;
  value: ArgValue;
}

export interface ArgumentsLayout {
  fields: readonly ArgField[];
  /** Notes for the arguments value itself (e.g. fields dropped from the top-level object). */
  notes: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrimitiveItem(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function escapePointer(key: string): string {
  return key.replace(/~/g, "~0").replace(/\//g, "~1");
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `1536` → "2 KB"; under a kilobyte, bytes; from a megabyte, one decimal of MB. */
export function formatOmittedBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The notes one cut entry adds to its value. */
export function cutNotes(cut: ArgumentsCut): string[] {
  const notes: string[] = [];
  if (cut.omittedBytes !== undefined) {
    notes.push(`shortened, ${formatOmittedBytes(cut.omittedBytes)} not shown`);
  }
  if (cut.omittedItems !== undefined) {
    notes.push(`${plural(cut.omittedItems, "more item", "more items")} not received`);
  }
  if (cut.omittedFields !== undefined) {
    notes.push(`${plural(cut.omittedFields, "more field", "more fields")} not received`);
  }
  return notes;
}

/** JSON Pointer → notes, in cut order. */
export function notesByPath(
  cuts: readonly ArgumentsCut[] | undefined,
): ReadonlyMap<string, readonly string[]> {
  const map = new Map<string, string[]>();
  for (const cut of cuts ?? []) {
    const notes = cutNotes(cut);
    if (notes.length === 0) continue;
    map.set(cut.path, [...(map.get(cut.path) ?? []), ...notes]);
  }
  return map;
}

function compactJson(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

function buildBody(
  value: unknown,
  path: string,
  depth: number,
  notes: ReadonlyMap<string, readonly string[]>,
): ArgBody {
  if (value === null || value === undefined) return { kind: "null" };
  if (typeof value === "string") {
    return value.includes("\n")
      ? { kind: "block", lines: value.split("\n") }
      : { kind: "text", text: value };
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return { kind: "scalar", text: String(value) };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { kind: "empty", text: "[]" };
    if (value.every(isPrimitiveItem)) {
      return { kind: "list", items: value.map((item) => String(item).replace(/\r?\n/g, " ")) };
    }
    if (depth > ARG_MAX_GROUP_DEPTH) return compactBody(value);
    return {
      kind: "group",
      fields: value.map((item, i) => ({
        name: `[${i}]`,
        value: buildValue(item, `${path}/${i}`, depth + 1, notes),
      })),
    };
  }
  if (isPlainObject(value)) {
    const entries = Object.entries(value);
    if (entries.length === 0) return { kind: "empty", text: "{}" };
    if (depth > ARG_MAX_GROUP_DEPTH) return compactBody(value);
    return {
      kind: "group",
      fields: entries.map(([name, item]) => ({
        name,
        value: buildValue(item, `${path}/${escapePointer(name)}`, depth + 1, notes),
      })),
    };
  }
  return { kind: "text", text: String(value) };
}

function compactBody(value: unknown): ArgBody {
  const full = compactJson(value);
  const text =
    full.length > ARG_COMPACT_MAX_CHARS ? `${full.slice(0, ARG_COMPACT_MAX_CHARS - 1)}…` : full;
  return { kind: "compact", text, full };
}

function buildValue(
  value: unknown,
  path: string,
  depth: number,
  notes: ReadonlyMap<string, readonly string[]>,
): ArgValue {
  return { ...buildBody(value, path, depth, notes), notes: notes.get(path) ?? [] };
}

/**
 * Layout of a call's arguments, or `null` when there is nothing to show (absent, `null`, or an empty
 * object). A bare non-object value is one unnamed field. `cuts` are the daemon's `argumentsCut`
 * (JSON Pointers into `args`).
 */
export function argumentsLayout(
  args: unknown,
  cuts: readonly ArgumentsCut[] | undefined,
): ArgumentsLayout | null {
  if (args === undefined || args === null) return null;
  const notes = notesByPath(cuts);
  if (isPlainObject(args)) {
    const entries = Object.entries(args);
    if (entries.length === 0) return null;
    return {
      fields: entries.map(([name, value]) => ({
        name,
        value: buildValue(value, `/${escapePointer(name)}`, 1, notes),
      })),
      notes: notes.get("") ?? [],
    };
  }
  return { fields: [{ name: null, value: buildValue(args, "", 1, notes) }], notes: [] };
}

/** Pretty-printed arguments as received, for "Copy as JSON". */
export function argumentsJson(args: unknown): string {
  return JSON.stringify(args, null, 2) ?? "";
}

/**
 * Header preview: the first top-level fields whose values are text, numbers, booleans or `null`, as
 * `key: value` joined by ` · `; text on one line. Empty text is skipped. Empty string when the
 * arguments are not an object or have no such field. Capped at `ARG_PREVIEW_MAX_CHARS`.
 */
export function argumentPreview(args: unknown): string {
  if (!isPlainObject(args)) return "";
  const parts: string[] = [];
  let length = 0;
  for (const [key, value] of Object.entries(args)) {
    let text: string;
    if (typeof value === "string") {
      text = value.replace(/\s*[\r\n]+\s*/g, " ").trim();
      if (text === "") continue;
    } else if (typeof value === "number" || typeof value === "boolean") {
      text = String(value);
    } else if (value === null) {
      text = "null";
    } else {
      continue;
    }
    const part = `${key}: ${text}`;
    parts.push(part);
    length += part.length + 3;
    if (length > ARG_PREVIEW_MAX_CHARS) break;
  }
  const joined = parts.join(" · ");
  return joined.length > ARG_PREVIEW_MAX_CHARS
    ? `${joined.slice(0, ARG_PREVIEW_MAX_CHARS - 1)}…`
    : joined;
}
