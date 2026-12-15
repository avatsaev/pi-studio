/**
 * Text helpers for context shake: find large fenced / XML blocks, structurally compact a long text,
 * and format the placeholders a shaken region leaves behind.
 *
 * Ported from oh-my-pi `packages/utils/src/shake-text.ts` (MIT License,
 * © Mario Zechner, Can Bölük, Stencil Labs), https://github.com/can1357/oh-my-pi.
 * Placeholder wording is omp's, so a model reads it the same in either tool.
 *
 * Self-contained on purpose: Pi loads this file as an extension module, so it imports nothing from the
 * workspace (swe/features/context-shake.md § Ground truth).
 */

/** Estimates the token count of a text (Pi's `estimateTokens` is chars / 4). */
export type TokenEstimate = (text: string) => number;

export interface BlockRange {
  /** Offset of the first delimiter character. */
  start: number;
  /** Offset just past the closing delimiter line, before its newline. */
  end: number;
  kind: "fence" | "xml";
  /** Estimated tokens of `text.slice(start, end)`. */
  tokens: number;
}

export interface StructuralCompaction {
  text: string;
  savedTokens: number;
}

export interface CompactOptions {
  /** Builds the closing footer from the omitted line count and the original token estimate. */
  footer?: (omittedLines: number, originalTokens: number) => string;
}

// XML tags start at column zero and use lowercase names (matches prompt formatting).
const OPENING_XML = /^<([a-z_-]+)(?:\s+[^>]*)?>$/;
const CLOSING_XML = /^<\/([a-z_-]+)>$/;
const SIGNAL_LINE =
  /(?:^|\s)(?:error|fail(?:ed|ure)?|panic|exception|traceback|assertion|warn(?:ing)?)\b|^(?:@@\s|---\s|\+\+\+\s|#{1,3}\s|(?:export\s+)?(?:async\s+)?(?:function|class|interface|type|const|enum)\s|(?:pub\s+)?(?:async\s+)?(?:fn|struct|enum|trait|impl|mod)\s|(?:async\s+)?def\s)/i;

const RECOVER = String.raw`(?: — recover: [^\n\]]+? \(region [1-9]\d*\))?`;
const SHAKE_MARKERS = new RegExp(
  [
    String.raw`\[shaken ~\d+ tokens${RECOVER}\]`,
    String.raw`\[… \d+ lines? compacted \(~\d+ tokens\)${RECOVER}\]`,
    String.raw`\[collapsed \d+ tool calls? \([^)\n]+\)${RECOVER}\]`,
  ].join("|"),
);

const MAX_LINES = 20;
const HEAD_LINES = 6;
const TAIL_LINES = 4;
const MAX_LINE_CHARS = 240;
/** Minimum relative token reduction for structural compaction to beat keeping the text. */
const MIN_SAVINGS_RATIO = 0.35;
/** Minimum absolute tokens saved for structural compaction to be worthwhile. */
const MIN_SAVINGS_TOKENS = 48;

/** Find complete, outermost fenced and XML blocks of at least `minTokens`; unterminated blocks are ignored. */
export function blockRanges(
  text: string,
  minTokens: number,
  estimate: TokenEstimate,
): BlockRange[] {
  const found: Array<{ start: number; end: number; kind: "fence" | "xml" }> = [];
  let fenceStart = -1;
  const tagStack: string[] = [];
  let xmlStart = -1;
  let lineStart = 0;
  for (let i = 0; i <= text.length; i++) {
    if (i !== text.length && text[i] !== "\n") continue;
    const line = text.slice(lineStart, i);
    const trimmedStart = line.trimStart();
    if (trimmedStart.startsWith("```") || trimmedStart.startsWith("~~~")) {
      if (fenceStart < 0) {
        fenceStart = lineStart;
      } else {
        found.push({ start: fenceStart, end: i, kind: "fence" });
        fenceStart = -1;
      }
    } else if (fenceStart < 0) {
      const open = line.length === trimmedStart.length ? OPENING_XML.exec(line) : null;
      if (open) {
        if (tagStack.length === 0) xmlStart = lineStart;
        tagStack.push(open[1]!);
      } else {
        const close = CLOSING_XML.exec(trimmedStart);
        if (close && tagStack.at(-1) === close[1]) {
          tagStack.pop();
          if (tagStack.length === 0) found.push({ start: xmlStart, end: i, kind: "xml" });
        }
      }
    }
    lineStart = i + 1;
  }
  // Completed XML spans can contain fences or nested XML: keep only the outer span.
  found.sort((a, b) => a.start - b.start);
  const ranges: BlockRange[] = [];
  let lastEnd = -1;
  for (const block of found) {
    if (block.start < lastEnd) continue;
    lastEnd = block.end;
    const tokens = estimate(text.slice(block.start, block.end));
    if (tokens >= minTokens) ranges.push({ ...block, tokens });
  }
  return ranges;
}

function clampLine(line: string, maxChars: number): string {
  return line.length <= maxChars ? line : `${line.slice(0, maxChars - 1)}…`;
}

function defaultFooter(omittedLines: number, originalTokens: number): string {
  return `[… ${omittedLines} ${omittedLines === 1 ? "line" : "lines"} compacted (~${originalTokens} tokens)]`;
}

/**
 * Keep head lines, tail lines and structural anchor lines (errors, diff headers, headings, declarations)
 * in original order, then a footer. Returns `null` unless that saves at least 35 % and 48 tokens.
 */
export function compactStructurally(
  text: string,
  estimate: TokenEstimate,
  options: CompactOptions = {},
): StructuralCompaction | null {
  const originalTokens = estimate(text);
  const footer = options.footer ?? defaultFooter;
  const rawLines = text.split("\n");
  const totalLines = rawLines.length;
  const budgetForMiddle = Math.max(0, MAX_LINES - HEAD_LINES - TAIL_LINES);

  let candidate: string;
  if (totalLines <= HEAD_LINES + TAIL_LINES + 2) {
    // Few lines: only worth compacting when single lines are massive.
    if (text.length < MAX_LINE_CHARS * 3) return null;
    candidate = `${rawLines.map((line) => clampLine(line, MAX_LINE_CHARS)).join("\n")}\n${footer(0, originalTokens)}`;
  } else {
    const keep = new Set<number>();
    for (let i = 0; i < HEAD_LINES; i++) keep.add(i);
    for (let i = Math.max(HEAD_LINES, totalLines - TAIL_LINES); i < totalLines; i++) keep.add(i);
    const signals: number[] = [];
    for (let i = HEAD_LINES; i < totalLines - TAIL_LINES; i++) {
      const trimmed = rawLines[i]!.trim();
      if (trimmed.length > 0 && SIGNAL_LINE.test(trimmed)) signals.push(i);
    }
    if (signals.length <= budgetForMiddle) {
      for (const idx of signals) keep.add(idx);
    } else {
      // Sample evenly so early and late sections stay represented.
      for (let k = 0; k < budgetForMiddle; k++)
        keep.add(signals[Math.floor((k * signals.length) / budgetForMiddle)]!);
    }
    const kept = [...keep].toSorted((a, b) => a - b);
    const out: string[] = [];
    let prev = -1;
    for (const idx of kept) {
      const skipped = idx - prev - 1;
      if (skipped > 0) out.push(`… [${skipped} ${skipped === 1 ? "line" : "lines"} omitted]`);
      out.push(clampLine(rawLines[idx]!, MAX_LINE_CHARS));
      prev = idx;
    }
    out.push(footer(totalLines - kept.length, originalTokens));
    candidate = out.join("\n");
  }

  const savedTokens = originalTokens - estimate(candidate);
  if (savedTokens < MIN_SAVINGS_TOKENS || savedTokens < originalTokens * MIN_SAVINGS_RATIO)
    return null;
  return { text: candidate, savedTokens };
}

/** `[shaken ~1234 tokens — recover: <path> (region 3)]` */
export function shakenPlaceholder(tokens: number, spillPath: string, region: number): string {
  return `[shaken ~${tokens} tokens — recover: ${spillPath} (region ${region})]`;
}

/** `[… 412 lines compacted (~5120 tokens) — recover: <path> (region 4)]` */
export function compactedFooter(
  lines: number,
  tokens: number,
  spillPath: string,
  region: number,
): string {
  return `[… ${lines} ${lines === 1 ? "line" : "lines"} compacted (~${tokens} tokens) — recover: ${spillPath} (region ${region})]`;
}

/** `[collapsed 1 tool call (write) — recover: <path> (region 5)]`; `count` is the number of collapsed calls. */
export function collapsedNote(
  count: number,
  toolName: string,
  spillPath: string,
  region: number,
): string {
  return `[collapsed ${count} tool call${count === 1 ? "" : "s"} (${toolName}) — recover: ${spillPath} (region ${region})]`;
}

/** True when `text` holds a shake placeholder, compaction footer or collapse note: such a region is never shaken again. */
export function isShakePlaceholder(text: string): boolean {
  return SHAKE_MARKERS.test(text);
}
