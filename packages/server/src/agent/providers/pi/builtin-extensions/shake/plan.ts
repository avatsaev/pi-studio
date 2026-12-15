/**
 * The shake planner: picks which regions to elide, compact or collapse, and turns the choice into the
 * `context_edit` drafts that apply it.
 *
 * Ported from oh-my-pi `planProgressiveShake` (`packages/agent/src/compaction/shake.ts`; MIT License,
 * © Mario Zechner, Can Bölük, Stencil Labs), https://github.com/can1357/oh-my-pi. Kept: dead-weight elision
 * first, then compact → elide → collapse in ascending relevance, with a token target (automatic shake) or
 * without one (manual shake: compact the top 30 % of the rest, elide the others). Dropped: prose and thinking
 * regions (D4) and the soft protected-tail relaxation (the tail is never touched).
 *
 * Pure and self-contained (Pi loads this file as an extension module): relative imports and erased Pi types
 * only. Writing the spill file and appending the edits is the caller's job.
 */

import type { ContextEditableContent, SessionEntry } from "@earendil-works/pi-coding-agent";

import type { ShakePreset } from "./presets.js";
import {
  COLLAPSED_EXCHANGE_STUB_TOKENS,
  collectRegions,
  HIGH_RELEVANCE_THRESHOLD,
  projectBranch,
  regionKey,
  scoreRegions,
  type Region,
  type ToolExchangeRegion,
} from "./regions.js";
import {
  collapsedNote,
  compactedFooter,
  compactStructurally,
  shakenPlaceholder,
  type TokenEstimate,
} from "./text.js";

/** Fraction of non-dead-weight regions kept structurally compacted by an unbudgeted (manual) shake. */
const UNBUDGETED_COMPACT_TOP_FRACTION = 0.3;
/** Stage-1 tolerance when comparing scores (omp). */
const SCORE_EPSILON = 1e-6;

type Content = ContextEditableContent;
type ContentBlock = Exclude<Content, string>[number];

export interface ShakeOptions {
  /** Absolute path of the spill file every placeholder points at. */
  spillPath: string;
  /** Stop shaking once the estimated context reaches this many tokens (automatic shake). */
  targetTokens?: number;
}

/** One shaken region, as the spill file records it. */
export interface ShakeItem {
  /** 1-based region number, as printed in the placeholder. */
  region: number;
  label: string;
  /** The original text the region held. */
  text: string;
  action: "elide" | "compact" | "collapse";
}

/** A `context_edit` entry to append: the latest edit per target wins, so it holds all of the entry's changes. */
export interface ContextEditDraft {
  type: "context_edit";
  targetId: string;
  replacement: { content: Content };
}

export interface ShakePlan {
  items: ShakeItem[];
  drafts: ContextEditDraft[];
  tokensBefore: number;
  tokensAfter: number;
  savedTokens: number;
}

type Action = ShakeItem["action"];

interface Decision {
  action: Action;
  saved: number;
}

/** Everything one entry's edit changes, collected before the content is rebuilt. */
interface EntryEdit {
  /** New text of a tool result (its text blocks collapse into this one block; images stay). */
  result?: string;
  blocks: Array<{ blockIndex: number; start: number; end: number; text: string }>;
  collapsedCalls: Set<string>;
}

/**
 * Plans a shake of the active branch `entries` (as `SessionManager.getBranch()` returns them). An empty plan
 * (no items, no drafts) means nothing is eligible or the saving is below the preset's minimum.
 */
export function planShake(
  entries: readonly SessionEntry[],
  preset: ShakePreset,
  estimate: TokenEstimate,
  options: ShakeOptions,
): ShakePlan {
  const branch = projectBranch(entries, estimate);
  const tokensBefore = branch.totalTokens;
  const empty: ShakePlan = {
    items: [],
    drafts: [],
    tokensBefore,
    tokensAfter: tokensBefore,
    savedTokens: 0,
  };
  const regions = collectRegions(branch, preset, estimate);
  if (regions.length === 0) return empty;

  const scores = scoreRegions(regions, branch.entries.length);
  const scoreOf = (region: Region): number => scores.get(regionKey(region)) ?? 0.5;
  const byShedOrder = (a: Region, b: Region): number => {
    const diff = scoreOf(a) - scoreOf(b);
    return Math.abs(diff) > SCORE_EPSILON ? diff : b.tokens - a.tokens;
  };
  // Among high-relevance regions under a tight target, shed low value-per-token giants before many small ones.
  const density = (region: Region): number =>
    scoreOf(region) / Math.max(1, Math.log2(Math.max(256, region.tokens) / 128));
  const byHighRelDensity = (a: Region, b: Region): number => {
    const diff = density(a) - density(b);
    return Math.abs(diff) > SCORE_EPSILON ? diff : byShedOrder(a, b);
  };

  const target = options.targetTokens === undefined ? undefined : Math.max(0, options.targetTokens);
  const decisions = new Map<Region, Decision>();
  const collapsedCallIds = new Set<string>();
  /** The tool-result decision per call, credited back when an exchange collapse supersedes it. */
  const resultRegionByCall = new Map<string, Region>();
  let current = tokensBefore;

  const decide = (region: Region, decision: Decision): void => {
    const previous = decisions.get(region)?.saved ?? 0;
    decisions.set(region, decision);
    current = Math.max(0, current - (decision.saved - previous));
    if (region.kind === "toolResult") resultRegionByCall.set(region.toolCallId, region);
  };

  const elide = (region: Region): boolean => {
    if (region.kind === "toolExchange") return false;
    if (region.kind === "toolResult" && collapsedCallIds.has(region.toolCallId)) return false;
    const previous = decisions.get(region);
    if (previous?.action === "elide") return false;
    const saved = region.tokens - estimate(shakenPlaceholder(region.tokens, options.spillPath, 1));
    // A placeholder no smaller than the region (or than its compaction) only loses content.
    if (saved <= (previous?.saved ?? 0)) return false;
    decide(region, { action: "elide", saved });
    return true;
  };

  const compact = (region: Region): boolean => {
    if (decisions.has(region) || region.kind === "toolExchange") return false;
    if (region.kind === "toolResult" && collapsedCallIds.has(region.toolCallId)) return false;
    const compacted = compactStructurally(region.originalText, estimate, {
      footer: (lines) => compactedFooter(lines, region.tokens, options.spillPath, 1),
    });
    if (!compacted) return false;
    decide(region, { action: "compact", saved: region.tokens - estimate(compacted.text) });
    return true;
  };

  const collapse = (region: ToolExchangeRegion): boolean => {
    if (collapsedCallIds.has(region.toolCallId)) return false;
    const prior = resultRegionByCall.get(region.toolCallId);
    const priorSaved = prior ? (decisions.get(prior)?.saved ?? 0) : 0;
    // The call stub and the result note survive, so only the excess over them is saved.
    const saved = Math.max(0, region.tokens - COLLAPSED_EXCHANGE_STUB_TOKENS);
    if (saved <= priorSaved) return false;
    if (prior) {
      decisions.delete(prior);
      current += priorSaved;
      resultRegionByCall.delete(region.toolCallId);
    }
    collapsedCallIds.add(region.toolCallId);
    decide(region, { action: "collapse", saved });
    return true;
  };

  const content = regions.filter((region) => region.kind !== "toolExchange");
  const deadWeight = content.filter(isDeadWeight).toSorted(byShedOrder);
  const regular = content.filter((region) => !isDeadWeight(region)).toSorted(byShedOrder);
  const exchanges = regions
    .filter((region): region is ToolExchangeRegion => region.kind === "toolExchange")
    .toSorted(byShedOrder);

  for (const region of deadWeight) elide(region);

  if (target !== undefined) {
    const isLow = (region: Region): boolean => scoreOf(region) < HIGH_RELEVANCE_THRESHOLD;
    const lowRegular = regular.filter(isLow);
    const highRegular = regular.filter((region) => !isLow(region)).toSorted(byHighRelDensity);
    const lowExchanges = exchanges.filter(isLow);
    const highExchanges = exchanges.filter((region) => !isLow(region)).toSorted(byHighRelDensity);
    const run = (list: readonly Region[], apply: (region: Region) => boolean): void => {
      for (const region of list) {
        if (current <= target) return;
        apply(region);
      }
    };
    const collapseAll = (region: Region): boolean =>
      region.kind === "toolExchange" && collapse(region);
    run(lowRegular, compact);
    run(lowRegular, elide);
    run(lowExchanges, collapseAll);
    run(highRegular, compact);
    run(highRegular, elide);
    run(highExchanges, collapseAll);
  } else {
    // Oversized-call exchanges rank alongside: the shed share collapses them, the kept share leaves them verbatim.
    const ranked: Region[] = [...exchanges, ...regular].toSorted(byShedOrder);
    const keepCompact =
      ranked.length >= 3
        ? Math.max(1, Math.round(ranked.length * UNBUDGETED_COMPACT_TOP_FRACTION))
        : 0;
    const shedCount = ranked.length - keepCompact;
    for (let i = 0; i < ranked.length; i++) {
      const region = ranked[i]!;
      if (i < shedCount) {
        if (region.kind === "toolExchange") collapse(region);
        else elide(region);
      } else if (region.kind !== "toolExchange" && !compact(region)) {
        elide(region);
      }
    }
  }

  if (decisions.size === 0) return empty;

  // Render in document order so region numbers follow the conversation.
  const selected = regions
    .filter((region) => decisions.has(region))
    .toSorted(
      (a, b) =>
        a.entryIndex - b.entryIndex ||
        (a.kind === "block" && b.kind === "block" ? a.start - b.start : 0),
    );
  const edits = new Map<number, EntryEdit>();
  const editOf = (index: number): EntryEdit => {
    let edit = edits.get(index);
    if (!edit) {
      edit = { blocks: [], collapsedCalls: new Set() };
      edits.set(index, edit);
    }
    return edit;
  };
  const items: ShakeItem[] = [];
  let savedTokens = 0;
  selected.forEach((region, index) => {
    const number = index + 1;
    let action = decisions.get(region)!.action;
    let replacement: string;
    if (action === "collapse") {
      const exchange = region as ToolExchangeRegion;
      replacement = collapsedNote(1, exchange.toolName, options.spillPath, number);
      editOf(exchange.assistantEntryIndex).collapsedCalls.add(exchange.toolCallId);
      savedTokens += Math.max(0, region.tokens - COLLAPSED_EXCHANGE_STUB_TOKENS);
    } else {
      const compacted =
        action === "compact"
          ? compactStructurally(region.originalText, estimate, {
              footer: (lines) => compactedFooter(lines, region.tokens, options.spillPath, number),
            })
          : null;
      if (compacted) {
        replacement = compacted.text;
      } else {
        action = "elide";
        replacement = shakenPlaceholder(region.tokens, options.spillPath, number);
      }
      // Signed: the total is what the context really loses.
      savedTokens += region.tokens - estimate(replacement);
    }
    if (region.kind === "block") {
      editOf(region.entryIndex).blocks.push({
        blockIndex: region.blockIndex,
        start: region.start,
        end: region.end,
        text: replacement,
      });
    } else {
      editOf(region.entryIndex).result = replacement;
    }
    items.push({ region: number, label: region.label, text: region.originalText, action });
  });

  if (savedTokens <= 0 || savedTokens < preset.minSavings) return empty;

  const drafts: ContextEditDraft[] = [];
  for (const index of [...edits.keys()].toSorted((a, b) => a - b)) {
    const projected = branch.entries[index]!;
    drafts.push({
      type: "context_edit",
      targetId: projected.entry.id,
      replacement: { content: rebuildContent(projected.content!, edits.get(index)!) },
    });
  }
  return {
    items,
    drafts,
    tokensBefore,
    tokensAfter: Math.max(0, tokensBefore - savedTokens),
    savedTokens,
  };
}

/** The entry's current projected content with `edit` applied; images and untouched blocks stay as they are. */
const isDeadWeight = (region: Region): boolean => region.deadWeight !== null;

function rebuildContent(content: Content, edit: EntryEdit): Content {
  if (edit.result !== undefined) {
    const blocks: ContentBlock[] = typeof content === "string" ? [] : content;
    // Only a tool result takes this branch, and Pi's tool-result content is the text/image member of the union.
    const rebuilt = [
      { type: "text", text: edit.result },
      ...blocks.filter((block) => block.type !== "text"),
    ];
    return rebuilt as Content;
  }
  const replaceRanges = (text: string, blockIndex: number): string => {
    let out = text;
    const ranges = edit.blocks
      .filter((block) => block.blockIndex === blockIndex)
      .toSorted((a, b) => b.start - a.start);
    for (const range of ranges) out = out.slice(0, range.start) + range.text + out.slice(range.end);
    return out;
  };
  if (typeof content === "string") return replaceRanges(content, -1);
  const blocks: ContentBlock[] = content;
  const mapped = blocks.map((block, blockIndex): ContentBlock => {
    if (block.type === "text") return { ...block, text: replaceRanges(block.text, blockIndex) };
    if (block.type === "toolCall" && edit.collapsedCalls.has(block.id))
      return { ...block, arguments: {} };
    return block;
  });
  // The union of array types cannot express a same-shaped array of the union; the blocks keep their types.
  return mapped as Content;
}
