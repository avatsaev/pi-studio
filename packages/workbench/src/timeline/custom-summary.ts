/**
 * Pure field summary for a custom message whose text is a field set (swe/features/custom-message-rows.md
 * § Field summary, C7, C8). Values are classified by shape only: no field name or `customType` has a
 * meaning here. The only fixed vocabularies are the status words of C7 and the acronyms of C8.
 */

export type ValueKind = "sentence" | "word" | "path" | "id" | "other";
/** `StatusBadge` variants. */
export type Tone = "success" | "error" | "warning" | "muted";

export interface SummaryChip {
  name: string;
  text: string;
  tone: Tone;
}

export interface SummaryProperty {
  name: string;
  label: string;
  kind: ValueKind | "chip";
  value: unknown;
}

export interface FieldSummary {
  /** The first sentence field. */
  title?: { name: string; text: string };
  /** Word and boolean fields, document order. */
  chips: SummaryChip[];
  /** The open card's list: chips, paths, sentences and others, ids last; document order within each. */
  properties: SummaryProperty[];
}

const SENTENCE = /\S\s+\S/;
const WHITESPACE = /\s/;
const PATH_START = /^(?:\/|~\/|[A-Za-z]:\\)/;
const WORD = /^[A-Za-z][A-Za-z_-]{0,23}$/;
const LETTER = /[A-Za-z]/;
const DIGIT = /[0-9]/;
const ID_MIN_LENGTH = 6;

/** The three fixed status word lists of C7. */
const TONE_BY_WORD: Readonly<Record<string, Tone>> = {
  ok: "success",
  done: "success",
  complete: "success",
  completed: "success",
  success: "success",
  succeeded: "success",
  passed: "success",
  finished: "success",
  failed: "error",
  failure: "error",
  error: "error",
  errored: "error",
  crashed: "error",
  aborted: "error",
  timeout: "error",
  running: "warning",
  pending: "warning",
  queued: "warning",
  waiting: "warning",
  started: "warning",
  retrying: "warning",
  in_progress: "warning",
  "in-progress": "warning",
};
/** The fixed acronym list of C8. */
const ACRONYMS: Readonly<Record<string, true>> = {
  id: true,
  url: true,
  uri: true,
  api: true,
  ui: true,
  pid: true,
  bg: true,
  cpu: true,
  gpu: true,
  json: true,
  xml: true,
  sha: true,
};

/** Kind of a value by its shape; the first matching row of the spec's table wins. */
export function classifyValue(value: unknown): ValueKind {
  if (typeof value === "boolean") return "word";
  if (typeof value !== "string") return "other";
  if (SENTENCE.test(value)) return "sentence";
  const hasWhitespace = WHITESPACE.test(value);
  if (!hasWhitespace && PATH_START.test(value)) return "path";
  if (WORD.test(value)) return "word";
  if (!hasWhitespace && value.length >= ID_MIN_LENGTH && LETTER.test(value) && DIGIT.test(value)) {
    return "id";
  }
  return "other";
}

/** Colour of a word chip (C7); every word outside the three lists, and every boolean, is `muted`. */
export function statusTone(word: string): Tone {
  const lower = word.toLowerCase();
  return Object.hasOwn(TONE_BY_WORD, lower) ? (TONE_BY_WORD[lower] ?? "muted") : "muted";
}

/** `output_file`, `outputFile` → "Output file"; acronyms upper-cased (C8). No word: the name verbatim. */
export function humanizeLabel(name: string): string {
  const words = name
    .replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2")
    .split(/[\s_\-.:]+/)
    .filter((word: string): boolean => word !== "")
    .map((word: string): string => {
      const lower = word.toLowerCase();
      return Object.hasOwn(ACRONYMS, lower) ? lower.toUpperCase() : lower;
    });
  const first = words[0];
  if (first === undefined) return name;
  words[0] = first.replace(/^./u, (ch: string): string => ch.toUpperCase());
  return words.join(" ");
}

/** Title, chips and ordered properties of a field set. */
export function summarizeFields(fields: Readonly<Record<string, unknown>>): FieldSummary {
  const summary: FieldSummary = { chips: [], properties: [] };
  const chips: SummaryProperty[] = [];
  const paths: SummaryProperty[] = [];
  const plain: SummaryProperty[] = [];
  const ids: SummaryProperty[] = [];

  for (const [name, value] of Object.entries(fields)) {
    const kind = classifyValue(value);
    if (kind === "sentence" && summary.title === undefined) {
      summary.title = { name, text: (value as string).trim() };
      continue;
    }
    const label = humanizeLabel(name);
    switch (kind) {
      case "word": {
        const text = String(value);
        summary.chips.push({ name, text, tone: statusTone(text) });
        chips.push({ name, label, kind: "chip", value });
        break;
      }
      case "path":
        paths.push({ name, label, kind, value });
        break;
      case "id":
        ids.push({ name, label, kind, value });
        break;
      default:
        plain.push({ name, label, kind, value });
    }
  }
  summary.properties = [...chips, ...paths, ...plain, ...ids];
  return summary;
}
