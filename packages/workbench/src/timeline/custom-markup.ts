/**
 * Pure markup detection for a custom message's text (swe/features/custom-message-rows.md
 * § Markup detection). Decides whether the whole trimmed text is prose, a flat field set (JSON object
 * or flat XML) or code (any other JSON value or balanced XML). Linear scans only: no DOM parser, so
 * extension text never becomes a document and the module runs without a browser.
 */

/** Longest text (UTF-8 bytes, trimmed) that is inspected; anything longer is prose. */
export const MARKUP_MAX_BYTES = 64 * 1024;

export type MarkupView =
  /** Markdown body. */
  | { kind: "prose" }
  /** A flat set of fields: a JSON object with at least one key, or flat XML. */
  | { kind: "fields"; source: "xml" | "json"; root?: string; fields: Record<string, unknown> }
  /** Markup shown as highlighted code. `lineCount` counts the lines of the trimmed text. */
  | { kind: "code"; language: "xml" | "json"; root?: string; lineCount: number };

const PROSE: MarkupView = { kind: "prose" };

const NAME_PATTERN = "[A-Za-z_][A-Za-z0-9_.:-]*";
const NAME_AT_START = new RegExp(`^<(${NAME_PATTERN})`);
const NAME_START_CHAR = /[A-Za-z_]/;
const NAME_CHAR = /[A-Za-z0-9_.:-]/;
const ENTITY = /&(?:(lt|gt|amp|quot|apos)|#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6}));/g;
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};
const WHITESPACE = /\s/;
const encoder = new TextEncoder();

function withinByteCap(text: string): boolean {
  // A UTF-16 unit takes at most 3 UTF-8 bytes: only measure when the length alone cannot decide.
  if (text.length * 3 <= MARKUP_MAX_BYTES) return true;
  if (text.length > MARKUP_MAX_BYTES) return false;
  return encoder.encode(text).length <= MARKUP_MAX_BYTES;
}

function lineCountOf(text: string): number {
  let lines = 1;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) lines++;
  return lines;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    ENTITY,
    (match: string, named?: string, decimal?: string, hex?: string): string => {
      if (named !== undefined) return NAMED_ENTITIES[named] ?? match;
      const code = decimal !== undefined ? Number(decimal) : Number.parseInt(hex ?? "", 16);
      // Not a character (surrogate half, beyond Unicode, NUL): keep the reference as written.
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return match;
      return String.fromCodePoint(code);
    },
  );
}

function skipWhitespace(text: string, from: number, end: number): number {
  let i = from;
  while (i < end && WHITESPACE.test(text.charAt(i))) i++;
  return i;
}

/** End (exclusive) of the name that starts at `from`, or `from` when no name starts there. */
function nameEnd(text: string, from: number, end: number): number {
  if (from >= end || !NAME_START_CHAR.test(text.charAt(from))) return from;
  let i = from + 1;
  while (i < end && NAME_CHAR.test(text.charAt(i))) i++;
  return i;
}

/**
 * Fields of `<root><a>x</a><b/></root>` (`text` is the trimmed text, `root` its first tag's name and
 * the text already ends with `</root>`), or `null` when the element is not flat. The object has a null
 * prototype and entries are defined, never assigned, so `__proto__` is an ordinary field.
 */
function flatXmlFields(text: string, root: string): Record<string, unknown> | null {
  // Root start tag: no attributes, so only whitespace may sit between the name and `>`.
  let i = skipWhitespace(text, 1 + root.length, text.length);
  if (text.charAt(i) !== ">") return null;
  i++;
  const end = text.length - (root.length + 3);
  if (i > end) return null;

  const found = new Map<string, string | string[]>();
  while (true) {
    i = skipWhitespace(text, i, end);
    if (i === end) break;
    if (text.charAt(i) !== "<") return null;
    const nameFrom = i + 1;
    const nameTo = nameEnd(text, nameFrom, end);
    if (nameTo === nameFrom) return null;
    const name = text.slice(nameFrom, nameTo);
    i = skipWhitespace(text, nameTo, end);
    let value: string;
    if (text.startsWith("/>", i)) {
      value = "";
      i += 2;
    } else if (text.charAt(i) === ">") {
      i++;
      const close = text.indexOf("<", i);
      if (close === -1 || close >= end) return null;
      const closeTag = `</${name}>`;
      if (!text.startsWith(closeTag, close)) return null;
      value = decodeEntities(text.slice(i, close));
      i = close + closeTag.length;
    } else {
      return null;
    }
    const previous = found.get(name);
    if (previous === undefined) found.set(name, value);
    else if (Array.isArray(previous)) previous.push(value);
    else found.set(name, [previous, value]);
  }
  if (found.size === 0) return null;

  const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [name, value] of found) {
    Object.defineProperty(fields, name, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return fields;
}

/** Index just after the `>` that ends the tag whose `<` is at `from`; quotes may hold a `>`. -1 when unterminated. */
function tagEnd(text: string, from: number): number {
  let quote = "";
  for (let i = from + 1; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quote !== "") {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    }
  }
  return -1;
}

/** Skips a comment, CDATA section, processing instruction or declaration at `from`; -1 when unterminated. */
function skipSpecial(text: string, from: number): number {
  let terminator: string;
  if (text.startsWith("<!--", from)) terminator = "-->";
  else if (text.startsWith("<![CDATA[", from)) terminator = "]]>";
  else if (text.startsWith("<?", from)) terminator = "?>";
  else return tagEnd(text, from);
  const at = text.indexOf(terminator, from);
  return at === -1 ? -1 : at + terminator.length;
}

/**
 * True when `text` is exactly one element whose start tags are all closed in order (attributes, nesting,
 * CDATA, comments and processing instructions allowed). Nothing but whitespace may follow the root's end.
 */
function isBalanced(text: string): boolean {
  const open: string[] = [];
  let rootClosed = false;
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt === -1) return false;
    if (rootClosed && text.slice(i, lt).trim() !== "") return false;
    const next = text.charAt(lt + 1);
    if (next === "!" || next === "?") {
      const after = skipSpecial(text, lt);
      if (after === -1) return false;
      i = after;
      continue;
    }
    if (next === "/") {
      const to = nameEnd(text, lt + 2, text.length);
      const name = text.slice(lt + 2, to);
      const after = skipWhitespace(text, to, text.length);
      if (to === lt + 2 || text.charAt(after) !== ">") return false;
      if (open.pop() !== name) return false;
      i = after + 1;
      if (open.length === 0) rootClosed = true;
      continue;
    }
    if (rootClosed) return false;
    const to = nameEnd(text, lt + 1, text.length);
    if (to === lt + 1) return false;
    const after = tagEnd(text, lt);
    if (after === -1) return false;
    if (text.charAt(after - 2) !== "/") open.push(text.slice(lt + 1, to));
    else if (open.length === 0) return false; // a self-closed root cannot hold the element's end tag
    i = after;
  }
  return rootClosed && open.length === 0;
}

function xmlView(text: string): MarkupView {
  if (text.startsWith("<!") || text.startsWith("<?")) return PROSE;
  const match = NAME_AT_START.exec(text);
  if (match === null) return PROSE;
  const root = match[1] ?? "";
  if (!text.endsWith(`</${root}>`)) return PROSE;
  const fields = flatXmlFields(text, root);
  if (fields !== null) return { kind: "fields", source: "xml", root, fields };
  if (isBalanced(text))
    return { kind: "code", language: "xml", root, lineCount: lineCountOf(text) };
  return PROSE;
}

function jsonView(text: string): MarkupView {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return PROSE;
  }
  if (isPlainObject(value) && Object.keys(value).length > 0) {
    return { kind: "fields", source: "json", fields: value };
  }
  return { kind: "code", language: "json", lineCount: lineCountOf(text) };
}

/** Whether the whole trimmed text is prose, a field set or code. */
export function markupView(text: string): MarkupView {
  const trimmed = text.trim();
  if (trimmed === "" || !withinByteCap(trimmed)) return PROSE;
  const first = trimmed.charAt(0);
  if (first === "{" || first === "[") return jsonView(trimmed);
  if (first === "<") return xmlView(trimmed);
  return PROSE;
}
