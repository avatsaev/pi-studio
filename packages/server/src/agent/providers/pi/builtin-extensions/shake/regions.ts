/**
 * Region collection and scoring for context shake: turns the active branch of a Pi session into the
 * candidate regions (large tool results, large fenced / XML blocks, tool-call exchanges with an oversized
 * argument) that the planner elides, compacts or collapses.
 *
 * Ported from oh-my-pi `packages/agent/src/compaction/shake.ts` (MIT License,
 * © Mario Zechner, Can Bölük, Stencil Labs), https://github.com/can1357/oh-my-pi, adapted to Pi's session
 * entries: the branch is first projected the way Pi builds model context (latest compaction boundary,
 * latest `context_edit` per entry), and only that projection is scanned. Pi's thinking blocks are never
 * regions in version 1 (swe/features/context-shake.md D4).
 *
 * Pure and self-contained on purpose: Pi loads this file as an extension module, so it imports Pi types
 * (erased at build) and relative files only, never workspace packages and never anything with I/O.
 */

import type { ContextEditableContent, SessionEntry } from "@earendil-works/pi-coding-agent";

import { blockRanges, isShakePlaceholder, type TokenEstimate } from "./text.js";

/** Rough token cost of a placeholder line; floors tool-result regions and feeds the savings gate. */
export const PLACEHOLDER_TOKEN_ESTIMATE = 16;
/**
 * Token cost of the `toolCall` block a collapsed exchange keeps: the call survives with `arguments = {}`,
 * so only the id/name/empty-object shell is billed.
 */
export const COLLAPSED_CALL_STUB_TOKENS = 12;
/**
 * Token cost of the one-line note a collapsed exchange leaves in its tool result. The result itself still
 * reaches the provider (dropping it would orphan the kept `toolCall`), so a collapse saves the exchange's
 * tokens minus the call stub and this note, never the whole exchange.
 */
export const COLLAPSED_STUB_NOTE_TOKENS = 18;
/** Total survivor cost of one collapsed exchange: kept call stub + result note. */
export const COLLAPSED_EXCHANGE_STUB_TOKENS =
  COLLAPSED_CALL_STUB_TOKENS + COLLAPSED_STUB_NOTE_TOKENS;
/** omp's default for {@link RegionConfig.toolCallArgMinTokens}. */
export const DEFAULT_TOOL_CALL_ARG_MIN_TOKENS = 200;
/** Score boundary separating low-relevance regions (shed first) from high-relevance regions. */
export const HIGH_RELEVANCE_THRESHOLD = 0.55;

/** Pi counts an image as 4,800 characters, i.e. 1,200 tokens (`estimateTokens`). */
const IMAGE_TOKENS = 1200;
/** Added to the `name(arguments)` estimate of a call to cover its id and framing (omp). */
const CALL_FRAMING_TOKENS = 14;
/** Tools whose results are never shaken: the model needs them verbatim to keep following them. */
const PROTECTED_TOOLS: ReadonlySet<string> = new Set(["skill"]);
const SKILL_URL_PREFIX = "skill://";
const SKILL_FILE = /(?:^|[\\/])SKILL\.md$/i;
/** The `<skill name=… location=…>` wrapper Pi expands `/skill:name` into (`parseSkillBlock` must still match it). */
const SKILL_BLOCK = /^<skill[\s>]/;
const SUMMARY_MAX_CHARS = 120;

type Content = ContextEditableContent;
type ContentBlock = Exclude<Content, string>[number];
type ToolCallBlock = Extract<ContentBlock, { type: "toolCall" }>;
type TextBlock = Extract<ContentBlock, { type: "text" }>;

export interface RegionConfig {
  /** The newest this-many tokens of the projection are never touched. */
  protectTokens: number;
  /** Minimum tokens for a fenced / XML block to be a region. */
  fenceMinTokens: number;
  /** Tokens in one string argument of a tool call that make its exchange collapsible. */
  toolCallArgMinTokens: number;
}

export type EntryRole = "user" | "assistant" | "toolResult" | "custom" | "other";

/** One entry of the model-visible branch, with the content a request would carry. */
export interface ProjectedEntry {
  /** The raw session entry (its own content may have been replaced by a `context_edit`). */
  entry: SessionEntry;
  role: EntryRole;
  /**
   * Content after the latest `context_edit`. Assistant and tool-result content is normalized to blocks;
   * user and custom content keeps its string form. Absent for entries without editable content, and when an
   * edit omits the entry.
   */
  content?: Content;
  /** An edit with `replacement: null` removed the entry from model context. */
  omitted: boolean;
  /** Estimated tokens the entry contributes to the model context. */
  tokens: number;
}

export interface ProjectedBranch {
  /** Entries in context order, starting at the latest compaction (when any) and its kept range. */
  entries: ProjectedEntry[];
  /** Sum of the entries' tokens. */
  totalTokens: number;
}

/** Why a region is cheap to lose. */
export type DeadWeight = "useless" | "superseded";

interface RegionBase {
  /** Id of the session entry whose content holds the region. */
  entryId: string;
  /** Position of that entry in {@link ProjectedBranch.entries}. */
  entryIndex: number;
  /** Estimated tokens of the removable content only; retained images are excluded. */
  tokens: number;
  originalText: string;
  /** Human label for the spill file: tool name, role or custom type. */
  label: string;
  /**
   * `useless`: the result is empty or a failure report. `superseded`: a later read of the same file or a later
   * edit/write to it replaces what this result showed. `null` for blocks.
   */
  deadWeight: DeadWeight | null;
}

/** A tool result with at least {@link PLACEHOLDER_TOKEN_ESTIMATE} tokens of text. */
export interface ToolResultRegion extends RegionBase {
  kind: "toolResult";
  toolCallId: string;
  toolName: string;
  /** Short summary of the paired call's arguments (path, command, query). */
  toolArgsSummary: string;
}

/**
 * A `(toolCall, toolResult)` pair whose call has an oversized string argument (a large `write`). Collapsing it
 * empties the call's arguments and replaces the result with a one-line note.
 */
export interface ToolExchangeRegion extends RegionBase {
  kind: "toolExchange";
  /** The assistant entry that owns the call. */
  assistantEntryId: string;
  assistantEntryIndex: number;
  toolCallId: string;
  toolName: string;
  toolArgsSummary: string;
  callTokens: number;
  resultTokens: number;
}

/** A large fenced or XML block inside a user, assistant or displayed custom-message text. */
export interface BlockRegion extends RegionBase {
  kind: "block";
  /** Index into the content array, or -1 for string-form content. */
  blockIndex: number;
  /** Character offsets into the block's text (start inclusive, end exclusive). */
  start: number;
  end: number;
}

export type Region = ToolResultRegion | ToolExchangeRegion | BlockRegion;

/** Stable key of a region, used by {@link scoreRegions}. */
export function regionKey(region: Region): string {
  switch (region.kind) {
    case "toolResult":
      return `${region.entryId}:toolResult`;
    case "toolExchange":
      return `${region.entryId}:toolExchange:${region.toolCallId}`;
    case "block":
      return `${region.entryId}:block:${region.blockIndex}:${region.start}:${region.end}`;
  }
}

function blocksOf(content: Content): ContentBlock[] {
  return typeof content === "string" ? [{ type: "text", text: content }] : content;
}

function textBlocks(content: Content): TextBlock[] {
  return blocksOf(content).filter((block): block is TextBlock => block.type === "text");
}

function contentTokens(content: Content, estimate: TokenEstimate): number {
  let tokens = 0;
  for (const block of blocksOf(content)) {
    if (block.type === "text") {
      if (block.text.length > 0) tokens += estimate(block.text);
    } else if (block.type === "image") {
      tokens += IMAGE_TOKENS;
    } else if (block.type === "thinking") {
      if (block.thinking.length > 0) tokens += estimate(block.thinking);
    } else if (block.type === "toolCall") {
      tokens += estimate(`${block.name}${JSON.stringify(block.arguments)}`);
    }
  }
  return tokens;
}

interface Classified {
  role: EntryRole;
  content?: Content;
  /** Text of entries whose content a `context_edit` cannot replace, counted toward tokens. */
  extraText?: string;
}

function classify(entry: SessionEntry): Classified {
  if (entry.type === "custom_message") return { role: "custom", content: entry.content ?? [] };
  if (entry.type === "compaction" || entry.type === "branch_summary")
    return { role: "other", extraText: entry.summary };
  if (entry.type !== "message") return { role: "other" };
  const message = entry.message;
  switch (message.role) {
    case "user":
      return { role: "user", content: message.content ?? [] };
    case "assistant":
      return { role: "assistant", content: message.content ?? [] };
    case "toolResult":
      return { role: "toolResult", content: message.content ?? [] };
    case "custom":
      return { role: "custom", content: message.content ?? [] };
    case "bashExecution":
      return {
        role: "other",
        extraText: message.excludeFromContext ? "" : `${message.command}\n${message.output}`,
      };
    case "branchSummary":
    case "compactionSummary":
      return { role: "other", extraText: message.summary };
    default:
      return { role: "other" };
  }
}

/** Assistant and tool-result content in string form means one text block, as Pi projects it. */
function normalize(role: EntryRole, content: Content): Content {
  return typeof content === "string" && (role === "assistant" || role === "toolResult")
    ? [{ type: "text", text: content }]
    : content;
}

/**
 * The entries a request is built from: the latest compaction followed by the range it kept and everything
 * after it (earlier entries are summarized away and never sent), each with its content after the latest
 * `context_edit`. Mirrors Pi's `buildContextEntries` / `projectContextEntry` on an already-resolved branch
 * (`SessionManager.getBranch()`).
 */
export function projectBranch(
  entries: readonly SessionEntry[],
  estimate: TokenEstimate,
): ProjectedBranch {
  let compactionIndex = -1;
  for (let i = 0; i < entries.length; i++)
    if (entries[i]!.type === "compaction") compactionIndex = i;

  let context: readonly SessionEntry[] = entries;
  if (compactionIndex >= 0) {
    const compaction = entries[compactionIndex]!;
    const firstKeptEntryId = compaction.type === "compaction" ? compaction.firstKeptEntryId : null;
    const kept: SessionEntry[] = [compaction];
    let inKeptRange = false;
    for (let i = 0; i < compactionIndex; i++) {
      const entry = entries[i]!;
      if (entry.id === firstKeptEntryId) inKeptRange = true;
      if (inKeptRange) kept.push(entry);
    }
    for (let i = compactionIndex + 1; i < entries.length; i++) kept.push(entries[i]!);
    context = kept;
  }

  const edits = new Map<string, Extract<SessionEntry, { type: "context_edit" }>>();
  for (const entry of context) if (entry.type === "context_edit") edits.set(entry.targetId, entry);

  const projected: ProjectedEntry[] = [];
  let totalTokens = 0;
  for (const entry of context) {
    const { role, content, extraText } = classify(entry);
    const edit = role === "other" ? undefined : edits.get(entry.id);
    let effective = content;
    let omitted = false;
    if (edit) {
      if (edit.replacement === null) {
        omitted = true;
        effective = undefined;
      } else {
        effective = edit.replacement.content;
      }
    }
    if (effective !== undefined) effective = normalize(role, effective);
    let tokens = effective === undefined ? 0 : contentTokens(effective, estimate);
    if (extraText) tokens += estimate(extraText);
    totalTokens += tokens;
    projected.push({ entry, role, content: effective, omitted, tokens });
  }
  return { entries: projected, totalTokens };
}

function toolResultOf(
  entry: ProjectedEntry,
): { toolCallId: string; toolName: string; isError: boolean } | undefined {
  if (entry.role !== "toolResult" || entry.entry.type !== "message") return undefined;
  const message = entry.entry.message;
  if (message.role !== "toolResult") return undefined;
  return {
    toolCallId: message.toolCallId,
    toolName: message.toolName,
    isError: message.isError === true,
  };
}

function argString(call: ToolCallBlock | undefined, key: string): string | undefined {
  const value = call?.arguments?.[key];
  return typeof value === "string" ? value : undefined;
}

function summarizeToolArgs(call: ToolCallBlock | undefined): string {
  const args = call?.arguments;
  if (!args || typeof args !== "object") return "";
  const primary = args.path ?? args.command ?? args.pattern ?? args.query ?? args.url ?? args.file;
  if (typeof primary !== "string" || primary.trim().length === 0) return "";
  const clean = primary.replace(/\s+/g, " ").trim();
  return clean.length > SUMMARY_MAX_CHARS ? `${clean.slice(0, SUMMARY_MAX_CHARS - 1)}…` : clean;
}

function isProtectedResult(toolName: string, call: ToolCallBlock | undefined): boolean {
  if (PROTECTED_TOOLS.has(toolName)) return true;
  if (toolName !== "read") return false;
  const path = argString(call, "path");
  return path !== undefined && (path.startsWith(SKILL_URL_PREFIX) || SKILL_FILE.test(path));
}

function readKey(call: ToolCallBlock): string | undefined {
  const path = argString(call, "path")?.trim();
  if (!path) return undefined;
  return `${path}\0${call.arguments.offset ?? ""}\0${call.arguments.limit ?? ""}`;
}

/**
 * Entry indexes of successful `read` results superseded by a later identical read (same path, offset and
 * limit) or by a later successful `edit` / `write` to the same path.
 */
function supersededReads(
  branch: ProjectedBranch,
  callsById: ReadonlyMap<string, ToolCallBlock>,
): Set<number> {
  const superseded = new Set<number>();
  const seenReads = new Set<string>();
  const modifiedPaths = new Set<string>();
  for (let i = branch.entries.length - 1; i >= 0; i--) {
    const projected = branch.entries[i]!;
    const result = projected.omitted ? undefined : toolResultOf(projected);
    if (!result || result.isError) continue;
    const call = callsById.get(result.toolCallId);
    if (!call) continue;
    if (call.name === "edit" || call.name === "write") {
      const path = argString(call, "path")?.trim();
      if (path) modifiedPaths.add(path);
    } else if (call.name === "read") {
      const key = readKey(call);
      if (key === undefined) continue;
      const path = key.slice(0, key.indexOf("\0"));
      if (seenReads.has(key) || modifiedPaths.has(path)) superseded.add(i);
      else seenReads.add(key);
    }
  }
  return superseded;
}

/** True when one string argument of `call` reaches `minTokens`. */
function hasOversizedArgument(
  call: ToolCallBlock,
  minTokens: number,
  estimate: TokenEstimate,
): boolean {
  for (const value of Object.values(call.arguments)) {
    // A token is never shorter than a character, so shorter values cannot reach `minTokens`.
    if (typeof value === "string" && value.length >= minTokens && estimate(value) >= minTokens)
      return true;
  }
  return false;
}

/**
 * Every shakeable region of the projected branch, in document order (a tool result's region precedes its
 * exchange). Never a region: anything in the newest `protectTokens`, the newest user message, the latest
 * assistant reply, image blocks, `skill` results, reads of skill files and expanded `/skill:` blocks, anything
 * already holding a shake placeholder (a compacted block's footer follows it), and user text outside fenced or
 * XML blocks.
 */
export function collectRegions(
  branch: ProjectedBranch,
  config: RegionConfig,
  estimate: TokenEstimate,
): Region[] {
  const { entries } = branch;
  let newestUser = -1;
  let latestAssistant = -1;
  const callsById = new Map<string, ToolCallBlock>();
  const ownerById = new Map<string, number>();
  for (let i = 0; i < entries.length; i++) {
    const projected = entries[i]!;
    if (projected.omitted) continue;
    if (projected.role === "user") newestUser = i;
    if (projected.role !== "assistant") continue;
    latestAssistant = i;
    for (const block of blocksOf(projected.content ?? [])) {
      if (block.type !== "toolCall") continue;
      callsById.set(block.id, block);
      ownerById.set(block.id, i);
    }
  }
  const superseded = supersededReads(branch, callsById);

  const regions: Region[] = [];
  // The protected tail is the suffix whose entries each have fewer than `protectTokens` tokens after them.
  let tailStart = entries.length;
  for (let tokensAfter = 0; tailStart > 0 && tokensAfter < config.protectTokens; ) {
    tailStart--;
    tokensAfter += entries[tailStart]!.tokens;
  }

  for (let i = 0; i < entries.length; i++) {
    const projected = entries[i]!;
    if (projected.omitted || projected.content === undefined) continue;
    if (i >= tailStart || i === newestUser || i === latestAssistant) continue;
    const entryId = projected.entry.id;

    if (projected.role === "toolResult") {
      const result = toolResultOf(projected);
      if (!result) continue;
      const call = callsById.get(result.toolCallId);
      if (isProtectedResult(result.toolName, call)) continue;
      const blocks = blocksOf(projected.content);
      const fragments = textBlocks(projected.content)
        .map((block) => block.text)
        .filter((text) => text.length > 0);
      const originalText = fragments.join("\n");
      if (fragments.some(isShakePlaceholder)) continue;
      const tokens = fragments.length === 0 ? 0 : estimate(originalText);
      const deadWeight: DeadWeight | null =
        result.isError || originalText.trim().length === 0
          ? "useless"
          : superseded.has(i)
            ? "superseded"
            : null;
      const toolArgsSummary = summarizeToolArgs(call);

      if (tokens > PLACEHOLDER_TOKEN_ESTIMATE) {
        regions.push({
          kind: "toolResult",
          entryId,
          entryIndex: i,
          tokens,
          originalText,
          label: result.toolName,
          deadWeight,
          toolCallId: result.toolCallId,
          toolName: result.toolName,
          toolArgsSummary,
        });
      }

      const ownerIndex = ownerById.get(result.toolCallId);
      if (
        call &&
        ownerIndex !== undefined &&
        ownerIndex !== latestAssistant &&
        blocks.every((block) => block.type === "text") &&
        hasOversizedArgument(call, config.toolCallArgMinTokens, estimate)
      ) {
        const callJson = JSON.stringify(call.arguments ?? {});
        const callTokens = estimate(`${call.name}(${callJson})`) + CALL_FRAMING_TOKENS;
        const resultTokens = projected.tokens;
        // Only worth collapsing when the pair costs more than the stub pair it leaves.
        if (callTokens + resultTokens > COLLAPSED_EXCHANGE_STUB_TOKENS) {
          regions.push({
            kind: "toolExchange",
            entryId,
            entryIndex: i,
            tokens: callTokens + resultTokens,
            originalText: `${call.name}(${callJson})\n---\n${originalText}`,
            label: `${result.toolName} exchange`,
            deadWeight,
            assistantEntryId: entries[ownerIndex]!.entry.id,
            assistantEntryIndex: ownerIndex,
            toolCallId: result.toolCallId,
            toolName: result.toolName,
            toolArgsSummary,
            callTokens,
            resultTokens,
          });
        }
      }
      continue;
    }

    // Block regions live in user and assistant text and in displayed custom messages.
    const scansText =
      projected.role === "user" ||
      projected.role === "assistant" ||
      (projected.entry.type === "custom_message" && projected.entry.display);
    if (!scansText) continue;
    const label =
      projected.entry.type === "custom_message" ? projected.entry.customType : projected.role;
    const content = projected.content;
    if (typeof content === "string") {
      pushBlocks(regions, entryId, i, -1, content, label, config, estimate);
      continue;
    }
    for (let blockIndex = 0; blockIndex < content.length; blockIndex++) {
      const block = content[blockIndex]!;
      if (block.type === "text")
        pushBlocks(regions, entryId, i, blockIndex, block.text, label, config, estimate);
    }
  }
  return regions;
}

function pushBlocks(
  out: Region[],
  entryId: string,
  entryIndex: number,
  blockIndex: number,
  text: string,
  label: string,
  config: RegionConfig,
  estimate: TokenEstimate,
): void {
  for (const range of blockRanges(text, config.fenceMinTokens, estimate)) {
    const slice = text.slice(range.start, range.end);
    if (range.kind === "xml" && SKILL_BLOCK.test(slice)) continue;
    // A compacted block keeps its delimiters and puts its footer on the line right after the closing one.
    const followingEnd = text.indexOf("\n", range.end + 1);
    const following = text.slice(range.end + 1, followingEnd < 0 ? text.length : followingEnd);
    if (isShakePlaceholder(slice) || isShakePlaceholder(following)) continue;
    out.push({
      kind: "block",
      entryId,
      entryIndex,
      tokens: range.tokens,
      originalText: slice,
      label,
      deadWeight: null,
      blockIndex,
      start: range.start,
      end: range.end,
    });
  }
}

/**
 * Deterministic relevance in `[0, 1]`: higher survives longer, lower is shed first. Dead weight sinks to the
 * bottom (useless results 0, superseded reads 0.05); everything else rises with recency (position of its
 * entry in the branch) and gets a bonus for edits/writes and for user blocks. `entryCount` is the length of
 * the projected branch the regions came from.
 */
export function scoreRegions(regions: readonly Region[], entryCount: number): Map<string, number> {
  const scores = new Map<string, number>();
  const denominator = Math.max(1, entryCount - 1);
  for (const region of regions) {
    if (region.deadWeight === "useless") {
      scores.set(regionKey(region), 0);
      continue;
    }
    if (region.deadWeight === "superseded") {
      scores.set(regionKey(region), 0.05);
      continue;
    }
    const recency = Math.min(1, Math.max(0, region.entryIndex / denominator));
    let kindBonus = 0;
    if (region.kind === "block") kindBonus = region.label === "user" ? 0.14 : 0.06;
    else if (region.toolName === "edit" || region.toolName === "write") kindBonus = 0.15;
    scores.set(regionKey(region), Math.min(1, Math.max(0.06, 0.1 + 0.65 * recency + kindBonus)));
  }
  return scores;
}
