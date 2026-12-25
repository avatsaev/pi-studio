/**
 * A session's timeline as a WINDOW onto the daemon's timeline (`swe/features/daemon-performance.md`
 * § C5, C6): the newest part of a conversation, replaced by a snapshot, grown upwards one page at a
 * time, and kept current by live events. Pure — no store, no network, no React.
 *
 * Operations:
 *  - `fromSnapshot` — the newest page a subscription answered, plus the optimistic user rows the
 *    snapshot does not hold yet.
 *  - `prependPage` — the page before the window (`timeline.fetch({ direction: "before" })`).
 *  - `applyLive` — one live `agent_stream` event.
 *
 * Invariant: `prependPage(fromSnapshot(tail), older)` has the rows a replay of the whole range
 * (`replayEvents` over every item) gives. The reducer applies events forwards only, so the window
 * does not keep its source events and replay them: it replays just the page being added and joins
 * it to the rows it already holds. Rows of the window keep their identity (`id`, object), which is
 * what lets a list anchored on them stay where it is. Memory: the window holds rows only, plus two
 * facts (`firstClose`, `turnEnded`) that stand for the window's events for a prepend; nothing is
 * kept twice.
 *
 * What can span the boundary between a page and the window, and how it is joined:
 *  - a tool call (its start in the page, its result in the window): one row, at the start's place,
 *    detail merged as the reducer merges two events of one call;
 *  - a compaction (`started` in the page, its end in the window): same, by `compactionId`;
 *  - a tool call or compaction still open at the end of the page: the window's first turn end
 *    closes it, as the reducer would have when replaying across the boundary (`firstClose`,
 *    `turnEnded`);
 *  - a streaming assistant/reasoning row open at the end of the page: finalized. The daemon cuts
 *    pages between projected items and an item never splits a run of assistant/reasoning rows, so
 *    nothing in the window continues it.
 */

import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { flattenTimelineItems, type TimestampedEvent } from "../lib/protocol/events.js";
import { applyStreamEvent, finalizeStreamingRows, mergeTool, replayEvents } from "./reducer.js";
import {
  EMPTY_TIMELINE,
  type CompactionRow,
  type TimelineRow,
  type TimelineState,
  type ToolRow,
  type UserRow,
} from "./row-model.js";

/** Items a chat tab asks for in its snapshot and in each older page. */
export const TIMELINE_PAGE_LIMIT = 100;

/** How a turn that did not complete ended: what it makes of a tool call still running. */
type RunClose = "error" | "canceled";

export interface TimelineWindow extends TimelineState {
  /** The daemon timeline the sequence numbers below belong to; `null` until a snapshot. */
  timelineId: string | null;
  /** Sequence number of the first row held (a page's `seqStart`; the next one for an empty window). */
  seqStart: number;
  /** Sequence number of the newest row held; `null` when none. */
  seqEnd: number | null;
  /** Whether the daemon holds rows before `seqStart`. */
  hasOlder: boolean;
  /** Whether a snapshot has been applied: until then the rows are not the conversation. */
  loaded: boolean;
  /**
   * How the first `turn_failed` / `turn_canceled` in the window ended its turn, `null` if none.
   * A tool call still running in rows ABOVE the window is closed by that event.
   */
  firstClose: RunClose | null;
  /** Whether a turn ended in the window: a compaction still started in rows above is canceled by it. */
  turnEnded: boolean;
}

/** Nothing loaded: a restored session before its tab asks, or a draft. */
export const EMPTY_WINDOW: TimelineWindow = {
  ...EMPTY_TIMELINE,
  timelineId: null,
  seqStart: 0,
  seqEnd: null,
  hasOlder: false,
  loaded: false,
  firstClose: null,
  turnEnded: false,
};

/** The newest part of a timeline: the shape of a subscribe answer. */
export interface WindowSnapshot {
  timelineId: string;
  /** Projected items, oldest first. */
  items: readonly unknown[];
  seqStart: number;
  seqEnd: number | null;
  hasOlder: boolean;
}

/** A page before the window: the shape of a `fetch_agent_timeline_response` (`direction: "before"`). */
export interface OlderPage {
  timelineId: string;
  items: readonly unknown[];
  seqStart: number;
  seqEnd: number;
  hasOlder: boolean;
}

/** What a live frame carries besides its event. */
export interface LiveMeta {
  /** The daemon's sequence number; absent for an event that is not recorded (partial tool output, queue state). */
  seq?: number;
  /** ISO-8601 timestamp of the event's row. */
  timestamp?: string;
}

export interface PrependResult {
  window: TimelineWindow;
  /** The page does not continue this window (another timeline, or the window moved since the request): dropped. */
  stale: boolean;
}

interface EventFacts {
  firstClose: RunClose | null;
  turnEnded: boolean;
}

function eventFact(event: AgentStreamEvent): EventFacts {
  switch (event.kind) {
    case "turn_failed":
      return { firstClose: "error", turnEnded: true };
    case "turn_canceled":
      return { firstClose: "canceled", turnEnded: true };
    case "turn_completed":
      return { firstClose: null, turnEnded: true };
    default:
      return { firstClose: null, turnEnded: false };
  }
}

function joinFacts(earlier: EventFacts, later: EventFacts): EventFacts {
  return {
    firstClose: earlier.firstClose ?? later.firstClose,
    turnEnded: earlier.turnEnded || later.turnEnded,
  };
}

function factsOf(events: readonly TimestampedEvent[]): EventFacts {
  let facts: EventFacts = { firstClose: null, turnEnded: false };
  for (const { event } of events) {
    facts = joinFacts(facts, eventFact(event));
    if (facts.firstClose !== null) break; // later events cannot change either fact
  }
  return facts;
}

/** An optimistic user row still waiting for the daemon's `user_message`. */
export function isPendingUserRow(row: TimelineRow): row is UserRow {
  return row.kind === "user" && row.pending === true;
}

/**
 * The window a snapshot makes. `pending` are the optimistic user rows of the window it replaces:
 * one is kept — after the snapshot's rows, where a message just sent belongs — only when the
 * snapshot does not hold that message (its `user_message` carries the row's `clientMessageId`).
 */
export function fromSnapshot(
  snapshot: WindowSnapshot,
  pending: readonly UserRow[] = [],
): TimelineWindow {
  const events = flattenTimelineItems(snapshot.items);
  const state = replayEvents(events);

  const held = new Set<string>();
  for (const { event } of events) {
    if (event.kind === "user_message" && event.messageId !== undefined) held.add(event.messageId);
  }
  const kept = pending.filter((row) => !held.has(row.clientMessageId ?? ""));

  return {
    ...state,
    rows: kept.length > 0 ? [...state.rows, ...kept] : state.rows,
    timelineId: snapshot.timelineId,
    seqStart: snapshot.seqStart,
    seqEnd: snapshot.seqEnd,
    hasOlder: snapshot.hasOlder,
    loaded: true,
    ...factsOf(events),
  };
}

/**
 * One live event. An event the window already holds (its `seq` is not above `seqEnd`) is dropped;
 * one without a `seq` is applied and leaves `seqEnd` alone.
 */
export function applyLive(
  window: TimelineWindow,
  event: AgentStreamEvent,
  meta: LiveMeta = {},
): TimelineWindow {
  const { seq } = meta;
  if (seq !== undefined && window.seqEnd !== null && seq <= window.seqEnd) return window;
  const state = applyStreamEvent(window, event, meta.timestamp);
  return {
    ...window,
    ...state,
    seqEnd: seq ?? window.seqEnd,
    ...joinFacts(window, eventFact(event)),
  };
}

function mergeToolRows(older: ToolRow, later: ToolRow): ToolRow {
  const statusText = later.statusText ?? older.statusText;
  const parentCallId = later.parentCallId ?? older.parentCallId;
  return {
    ...older,
    tool: mergeTool(older.tool, later.tool),
    status: later.status,
    ...(parentCallId !== undefined ? { parentCallId } : {}),
    ...(statusText !== undefined ? { statusText } : {}),
  };
}

function mergeCompactionRows(older: CompactionRow, later: CompactionRow): CompactionRow {
  const { id: _id, kind: _kind, timestamp: _timestamp, ...fields } = later;
  return { ...older, ...fields };
}

/**
 * Grows the window upwards by the page before it. `before` is the cursor the page was requested
 * with (the window's `seqStart` at that time): a page requested for a window that has since been
 * replaced by another timeline, or by a snapshot starting elsewhere, does not continue this one
 * and comes back `stale`, the window unchanged.
 */
export function prependPage(
  window: TimelineWindow,
  page: OlderPage,
  before: number,
): PrependResult {
  if (!window.loaded || page.timelineId !== window.timelineId || before !== window.seqStart) {
    return { window, stale: true };
  }
  const events = flattenTimelineItems(page.items);
  if (events.length === 0) return { window: { ...window, hasOlder: page.hasOlder }, stale: false };

  // The page alone, as a replay gives it; its still-streaming rows cannot grow any more.
  const older = finalizeStreamingRows(replayEvents(events));
  const olderRows = older.rows.slice();
  const olderCompactions = new Map<string, number>();
  olderRows.forEach((row, index) => {
    if (row.kind === "compaction") olderCompactions.set(row.compactionId, index);
  });

  // A row of the window that continues a row of the page joins it; the rest follows the page.
  const joined = new Set<number>();
  const rest: TimelineRow[] = [];
  for (const row of window.rows) {
    if (row.kind === "tool") {
      const index = older.toolIndexByCallId[row.callId];
      const earlier = index === undefined ? undefined : olderRows[index];
      if (index !== undefined && earlier?.kind === "tool") {
        olderRows[index] = mergeToolRows(earlier, row);
        joined.add(index);
        continue;
      }
    } else if (row.kind === "compaction") {
      const index = olderCompactions.get(row.compactionId);
      const earlier = index === undefined ? undefined : olderRows[index];
      if (index !== undefined && earlier?.kind === "compaction") {
        olderRows[index] = mergeCompactionRows(earlier, row);
        joined.add(index);
        continue;
      }
    }
    rest.push(row);
  }

  // What the window's own events did to rows above it: the first failed or canceled turn closed a
  // tool call still running, any turn end cancelled a compaction still started.
  olderRows.forEach((row, index) => {
    if (joined.has(index)) return;
    if (row.kind === "tool" && row.status === "running" && window.firstClose !== null) {
      olderRows[index] = { ...row, status: window.firstClose, statusText: window.firstClose };
    } else if (row.kind === "compaction" && row.phase === "started" && window.turnEnded) {
      olderRows[index] = { ...row, phase: "canceled" };
    }
  });

  const rows = olderRows.concat(rest);
  const toolIndexByCallId: Record<string, number> = {};
  rows.forEach((row, index) => {
    if (row.kind === "tool") toolIndexByCallId[row.callId] = index;
  });
  const relocate = (index: number | null): number | null => {
    const row = index === null ? undefined : window.rows[index];
    return row === undefined ? null : rows.lastIndexOf(row);
  };

  return {
    stale: false,
    window: {
      ...window,
      rows,
      toolIndexByCallId,
      streamingAssistantIndex: relocate(window.streamingAssistantIndex),
      streamingReasoningIndex: relocate(window.streamingReasoningIndex),
      seqStart: page.seqStart,
      hasOlder: page.hasOlder,
      ...joinFacts(factsOf(events), window),
    },
  };
}
