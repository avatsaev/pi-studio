/**
 * TimelineRow — the render model streamed/replayed chat rows collapse into.
 * Discriminated union mirrors the POC's per-kind DOM append logic
 * (`handleAgentStream`, POC_TO_APP_PLAN_UI.md §4.3) without the DOM.
 */

import type { ArgumentsCut, ToolCallDetail } from "@av-pi-studio/protocol";

export type ToolCallStatus = "running" | "completed" | "error" | "canceled";

export interface UserRow {
  kind: "user";
  id: string;
  text: string;
  images?: Array<{ mimeType?: string; data?: string }>;
  /**
   * Client-generated id passed as `clientMessageId` on `createAgent`/`send` (features/
   * agent-sessions.md — the daemon echoes it back verbatim as the canonical `user_message`
   * event's `messageId` since the live pi provider never mints its own). Lets the optimistic
   * row inserted on Send reconcile against the server's broadcast instead of duplicating it.
   * Undefined for rows sourced from session-restore hydration/replay, which had no local
   * optimistic counterpart to reconcile against.
   */
  clientMessageId?: string;
  /**
   * True from the moment `Composer` inserts this row locally until the server's `user_message`
   * broadcast for the same `clientMessageId` confirms it (see `reducer.ts`'s `onUserMessage`).
   * Hydrated/replayed rows are never pending — they are already server-confirmed history.
   */
  pending?: boolean;
  /**
   * True when the RPC that was supposed to confirm this row (`createAgent`/`send`) rejected
   * before any `user_message` broadcast arrived — e.g. a dropped connection. Never confirmed,
   * never retried automatically; `pending` is cleared alongside it (see `reducer.ts`'s
   * `markUserMessageFailed`) so the row stops showing a spinner and shows a failure indicator
   * instead.
   */
  failed?: boolean;
  /**
   * True from the moment a steered message is optimistically inserted (`Composer`'s Steer path,
   * `clientMessageId`/`queued: true` on `addOptimisticUserMessage`) until a `queue_update` stream
   * event says Pi has handed it to the LLM. With the event's `steeringIds`/`followUpIds` a
   * confirmed row is queued exactly when its `clientMessageId` is listed (so every window shows
   * it, not only the one that steered); without ids it is a best-effort text match against
   * `steering[]` (see `reducer.ts`'s `onQueueUpdate`). Never set on a normal send.
   */
  queued?: boolean;
  /**
   * Daemon-owned ISO-8601 timestamp of the row that introduced this message (the optimistic
   * echo stamps `new Date().toISOString()` immediately on Send; the server's `user_message`
   * broadcast overwrites it with the canonical value on confirmation). Undefined only if it
   * arrived through a code path that predates this field (never happens for rows created going
   * forward).
   */
  timestamp?: string;
}

export interface AssistantRow {
  kind: "assistant";
  id: string;
  text: string;
  /**
   * True while more `assistant_message` deltas may still land in *this* row. Cleared as soon as
   * the block closes (`assistant_message.final`, a following tool call, or a turn boundary) —
   * that is the flag `AssistantRow` reads to switch from plain text to rendered markdown, so it
   * must never outlive the block it describes.
   */
  streaming: boolean;
  /** ISO-8601 timestamp of the row's first chunk (set once, at creation — never on later deltas). */
  timestamp?: string;
}

export interface ReasoningRow {
  kind: "reasoning";
  id: string;
  text: string;
  /** Same contract as `AssistantRow.streaming`. */
  streaming: boolean;
  /** Same contract as `AssistantRow.timestamp`. */
  timestamp?: string;
}

export interface ToolRow {
  kind: "tool";
  id: string;
  /** Stable key used to upsert/dedupe: `callId` when present, else `${tool.kind}:${detail}`. */
  callId: string;
  tool: ToolCallDetail;
  status: ToolCallStatus;
  /**
   * `callId` of the tool call that made this call (a `codemode` script's nested call); absent for
   * model-issued calls and for hydrated rows whose parent call is not in the timeline.
   */
  parentCallId?: string;
  /**
   * The wire's raw, free-form `tool_call.status` string (`messages.ts`'s `status: z.string()`),
   * alongside the normalized `status` above. `status` still drives border/wash treatment; this
   * carries provider-specific values (e.g. `"awaiting_approval"`) a card can render as plain text
   * instead of collapsing them into `"running"`. Unset when no event for this row has carried one.
   */
  statusText?: string;
  /**
   * Daemon-owned ISO-8601 timestamp of the tool call's **start** — stamped once when the row is
   * created and never touched by a later status update, so the row keeps a fixed position in time
   * as the call progresses. `ask-placement.ts` relies on this: an extension dialog raised *during*
   * a tool call sorts after the row that spawned it, and cannot be overtaken when the call
   * completes. Same optionality contract as `UserRow.timestamp`.
   */
  timestamp?: string;
}

export interface ErrorRow {
  kind: "error";
  id: string;
  text: string;
  /** Same contract as `UserRow.timestamp`. */
  timestamp?: string;
}

export interface SystemRow {
  kind: "system";
  id: string;
  text: string;
  /** Same contract as `UserRow.timestamp`. */
  timestamp?: string;
}

/**
 * An extension's `custom_message` (`pi.sendMessage` with `display`): a quiet line under a humanised
 * label of its `customType` (swe/features/custom-message-rows.md). Markup text (a field set or code)
 * folds by the tool-call rule; prose never folds.
 */
export interface CustomRow {
  kind: "custom";
  id: string;
  /** The extension's own message type, verbatim. */
  customType: string;
  /** Markdown, ANSI already removed by the daemon. Empty when the message had no text. */
  text: string;
  images?: Array<{ mimeType?: string; data?: string }>;
  /** The message's `details` as the extension sent it, trimmed by the daemon. Absent when it had none. */
  details?: unknown;
  /** What trimming removed from `details`. Absent when nothing was cut. */
  detailsCut?: ArgumentsCut[];
  /** Same contract as `UserRow.timestamp`. */
  timestamp?: string;
}

/**
 * One context compaction (manual or automatic), upserted in place by `compactionId` as the
 * daemon's `compaction` stream events arrive (`started` → `completed`/`failed`/`canceled`). Every
 * field except `compactionId`/`phase` is optional because a hydrated history carries only the
 * terminal event — a lone `completed` is a legal first sight of the row.
 */
export interface CompactionRow {
  kind: "compaction";
  id: string;
  compactionId: string;
  phase: "started" | "completed" | "failed" | "canceled";
  reason?: "manual" | "threshold" | "overflow";
  /** `shake` for a context shake (no model call, no `summary`); absent or `summary` otherwise. */
  method?: "shake" | "summary";
  /** Regions a shake replaced with placeholders. */
  regions?: number;
  tokensBefore?: number;
  /** Pi's own estimate of the context size after compaction — replaced by real stats on the next poll. */
  estimatedTokensAfter?: number;
  summary?: string;
  error?: string;
  /** An overflow compaction that will retry the failed turn once it finishes. */
  willRetry?: boolean;
  /** Same contract as `UserRow.timestamp`. */
  timestamp?: string;
}

export type TimelineRow =
  | UserRow
  | AssistantRow
  | ReasoningRow
  | ToolRow
  | ErrorRow
  | SystemRow
  | CustomRow
  | CompactionRow;

export interface TimelineState {
  rows: TimelineRow[];
  /** Index into `rows` of the in-progress assistant row, if any (fast tail lookup). */
  streamingAssistantIndex: number | null;
  /** Index into `rows` of the in-progress reasoning row, if any. */
  streamingReasoningIndex: number | null;
  /** callId → row index, for O(1) tool-call upsert. */
  toolIndexByCallId: Record<string, number>;
}

export const EMPTY_TIMELINE: TimelineState = {
  rows: [],
  streamingAssistantIndex: null,
  streamingReasoningIndex: null,
  toolIndexByCallId: {},
};

let rowSeq = 0;
export function nextRowId(): string {
  rowSeq += 1;
  return `row-${rowSeq}`;
}

/** Detail text extracted from a tool-call for display (POC `t.command || t.path || …`). */
export function toolDetailText(tool: ToolCallDetail): string {
  switch (tool.kind) {
    case "shell":
      return tool.command ?? "";
    case "read":
    case "write":
      return tool.path ?? "";
    case "edit":
      return tool.path ?? "";
    case "search":
      return tool.query ?? "";
    case "tool":
      return tool.name;
    default:
      return "";
  }
}

/** Stable dedupe key for a tool call (POC `e.callId || (t.kind + ":" + detail)`). */
export function toolCallKey(callId: string | undefined, tool: ToolCallDetail): string {
  return callId ?? `${tool.kind}:${toolDetailText(tool)}`;
}
