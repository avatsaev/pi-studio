/**
 * Pure `(TimelineState, AgentStreamEvent) → TimelineState` reducer. Replaces the POC's
 * imperative `handleAgentStream` DOM switch (POC_TO_APP_PLAN_UI.md §4.3). No DOM, no globals —
 * fully unit-testable.
 */

import type { AgentStreamEvent, ToolCallDetail } from "@av-pi-studio/protocol";
import {
  EMPTY_TIMELINE,
  nextRowId,
  toolCallKey,
  type CompactionRow,
  type TimelineRow,
  type TimelineState,
} from "./row-model.js";

/**
 * Flip a still-streaming assistant/reasoning row to its finalized form, in place on an already
 * copied `rows` array.
 *
 * This is the switch that swaps `AssistantRow`'s live block-by-block streaming render
 * (`StreamingMarkdown`: lean tail, blinking caret) for one canonical `<Markdown>` parse of the
 * whole text, so it must fire the moment a row can no longer grow. Clearing the streaming *index*
 * without clearing the row's `streaming` flag (what this reducer used to do on `tool_call`) strands
 * the row mid-stream forever — caret still blinking, last block never highlighted — because
 * `turn_completed` only ever finalizes the index it still holds, which is `null` by then.
 */
function finalizeRow(rows: TimelineRow[], index: number | null): void {
  if (index === null) return;
  const row = rows[index];
  if (!row) return;
  if (row.kind !== "assistant" && row.kind !== "reasoning") return;
  if (!row.streaming) return;
  rows[index] = { ...row, streaming: false };
}

/** Close both streaming rows — the stream has moved on to something that is neither. */
export function finalizeStreamingRows(state: TimelineState): TimelineState {
  if (state.streamingAssistantIndex === null && state.streamingReasoningIndex === null) {
    return state;
  }
  const rows = state.rows.slice();
  finalizeRow(rows, state.streamingAssistantIndex);
  finalizeRow(rows, state.streamingReasoningIndex);
  return { ...state, rows, streamingAssistantIndex: null, streamingReasoningIndex: null };
}

/**
 * Reset streaming refs for a new turn (POC: `turn_started` clears `currentBubble`/
 * `currentReasoning`/`toolEls`).
 *
 * `toolIndexByCallId` intentionally persists across turns — the POC only cleared `st.toolEls` on
 * `turn_started`, but tool rows themselves remain in the DOM; dedupe-by-callId is scoped to the
 * whole session, not the turn, and callIds are unique per invocation anyway.
 */
function onTurnStarted(state: TimelineState): TimelineState {
  return finalizeStreamingRows(state);
}

/**
 * `final` marks a block-close marker (Pi's `text_end`, mapped in the daemon's `event-mapper.ts`)
 * or a whole hydrated block — either way the text will not grow, so the row finalizes now rather
 * than at `turn_completed`, which is a whole tool loop away.
 */
function onAssistantMessage(
  state: TimelineState,
  text: string,
  final: boolean,
  timestamp?: string,
): TimelineState {
  const rows = state.rows.slice();
  finalizeRow(rows, state.streamingReasoningIndex); // POC: assistant_message clears currentReasoning
  let index = state.streamingAssistantIndex;
  if (index === null || rows[index]?.kind !== "assistant") {
    // A textless `final` marker with no open row has nothing to close — never open an empty row.
    if (!text)
      return { ...state, rows, streamingAssistantIndex: null, streamingReasoningIndex: null };
    const row: TimelineRow = {
      kind: "assistant",
      id: nextRowId(),
      text: "",
      streaming: true,
      timestamp,
    };
    rows.push(row);
    index = rows.length - 1;
  }
  const row = rows[index];
  if (!row || row.kind !== "assistant") return state; // unreachable given the guard above
  rows[index] = { ...row, text: row.text + text, streaming: !final };
  return {
    ...state,
    rows,
    streamingAssistantIndex: final ? null : index,
    streamingReasoningIndex: null,
  };
}

function onReasoning(
  state: TimelineState,
  text: string,
  final: boolean,
  timestamp?: string,
): TimelineState {
  const rows = state.rows.slice();
  finalizeRow(rows, state.streamingAssistantIndex); // POC: reasoning clears currentBubble
  let index = state.streamingReasoningIndex;
  if (index === null || rows[index]?.kind !== "reasoning") {
    if (!text)
      return { ...state, rows, streamingAssistantIndex: null, streamingReasoningIndex: null };
    const row: TimelineRow = {
      kind: "reasoning",
      id: nextRowId(),
      text: "",
      streaming: true,
      timestamp,
    };
    rows.push(row);
    index = rows.length - 1;
  }
  const row = rows[index];
  if (!row || row.kind !== "reasoning") return state;
  rows[index] = { ...row, text: row.text + text, streaming: !final };
  return {
    ...state,
    rows,
    streamingReasoningIndex: final ? null : index,
    streamingAssistantIndex: null,
  };
}

/**
 * Merge tool detail across upserts for the same callId. Pi splits detail across events: the
 * command/path arrive on `tool_execution_start` (→ status "running") while the edit diff and the
 * command's output arrive only on `tool_execution_end` (→ "completed"/"error"), which carries no
 * args. Overwriting wholesale would blank the command/path when the end event lands, so we keep
 * each existing non-empty field unless the incoming event provides a value for it. Same `kind`
 * always (both events describe the same tool), so the union stays well-formed.
 */
export function mergeTool(prev: ToolCallDetail, next: ToolCallDetail): ToolCallDetail {
  if (prev.kind !== next.kind) return next;
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(next)) {
    if (value !== undefined && value !== "") merged[key] = value;
  }
  return merged as ToolCallDetail;
}

/**
 * A terminal event's `output` is authoritative: taken verbatim (absent/empty clears streamed
 * partial output) so the live view equals a replay of the persisted start + end rows. Other
 * fields keep `mergeTool`'s keep-non-empty semantics.
 */
function mergeToolForStatus(
  prev: ToolCallDetail,
  next: ToolCallDetail,
  status: "running" | "completed" | "error",
): ToolCallDetail {
  const merged = mergeTool(prev, next);
  if (status === "running") return merged;
  const { output: _output, ...rest } = merged as ToolCallDetail & { output?: string };
  return (next.output ? { ...rest, output: next.output } : rest) as ToolCallDetail;
}

function onToolCall(
  state: TimelineState,
  event: Extract<AgentStreamEvent, { kind: "tool_call" }>,
  timestamp?: string,
): TimelineState {
  const key = toolCallKey(event.callId, event.tool);
  const status =
    event.status === "completed" || event.status === "error" ? event.status : "running";
  const existingIndex = state.toolIndexByCallId[key];
  const rows = state.rows.slice();
  // A tool call means the prose that preceded it is done — finalize it now instead of leaving it
  // in the plain-text streaming tier until the whole turn ends.
  finalizeRow(rows, state.streamingAssistantIndex);
  finalizeRow(rows, state.streamingReasoningIndex);

  if (existingIndex !== undefined && rows[existingIndex]?.kind === "tool") {
    const row = rows[existingIndex];
    if (row.kind !== "tool") return state;
    const statusText = event.status ?? row.statusText;
    const parentCallId = event.parentCallId ?? row.parentCallId;
    rows[existingIndex] = {
      ...row,
      tool: mergeToolForStatus(row.tool, event.tool, status),
      status,
      ...(parentCallId !== undefined ? { parentCallId } : {}),
      ...(statusText !== undefined ? { statusText } : {}),
    };
    return {
      ...state,
      rows,
      streamingAssistantIndex: null,
      streamingReasoningIndex: null,
    };
  }

  // Stamped ONLY here, in the create branch — never in the upsert above. The row must keep the
  // call's start time for its whole life, or it would slide past any extension dialog raised
  // during the call as soon as the status changed (see `ask-placement.ts`).
  const row: TimelineRow = {
    kind: "tool",
    id: nextRowId(),
    callId: key,
    tool: event.tool,
    status,
    ...(event.parentCallId !== undefined ? { parentCallId: event.parentCallId } : {}),
    ...(event.status !== undefined ? { statusText: event.status } : {}),
    timestamp,
  };
  rows.push(row);
  return {
    ...state,
    rows,
    toolIndexByCallId: { ...state.toolIndexByCallId, [key]: rows.length - 1 },
    streamingAssistantIndex: null,
    streamingReasoningIndex: null,
  };
}

/**
 * Crash-safety net: a turn ending while a compaction row is still `started` means its terminal
 * event will never arrive for this turn (the provider died, or the run was aborted mid-compaction),
 * so the divider must not spin forever.
 */
function cancelStartedCompactions(state: TimelineState): TimelineState {
  if (!state.rows.some((r) => r.kind === "compaction" && r.phase === "started")) return state;
  const rows = state.rows.map(
    (r): TimelineRow =>
      r.kind === "compaction" && r.phase === "started" ? { ...r, phase: "canceled" } : r,
  );
  return { ...state, rows };
}

/**
 * An aborted/failed turn never delivers `tool_execution_end` for in-flight tools, so a row left
 * `running` would keep its spinner (and live output tail) forever. Not applied on a normal
 * `turn_completed`, where every end event was delivered.
 */
function closeRunningTools(state: TimelineState, status: "canceled" | "error"): TimelineState {
  if (!state.rows.some((r) => r.kind === "tool" && r.status === "running")) return state;
  const rows = state.rows.map(
    (r): TimelineRow =>
      r.kind === "tool" && r.status === "running" ? { ...r, status, statusText: status } : r,
  );
  return { ...state, rows };
}

function onTurnCompleted(state: TimelineState): TimelineState {
  return cancelStartedCompactions(finalizeStreamingRows(state));
}

/**
 * Upsert one compaction by `compactionId`: create the row on first sight (any phase — hydrated
 * history delivers only the terminal event) and otherwise merge only the fields this event
 * carries, so a bare `completed` never blanks the `reason` the `started` event supplied.
 */
function onCompaction(
  state: TimelineState,
  event: Extract<AgentStreamEvent, { kind: "compaction" }>,
  timestamp?: string,
): TimelineState {
  const { kind: _kind, ...fields } = event;
  const carried = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  const index = state.rows.findIndex(
    (r) => r.kind === "compaction" && r.compactionId === event.compactionId,
  );
  if (index === -1) {
    const row: TimelineRow = {
      ...carried,
      kind: "compaction",
      id: nextRowId(),
      timestamp,
    } as CompactionRow;
    return { ...state, rows: [...state.rows, row] };
  }
  const rows = state.rows.slice();
  // The row keeps its start-time `timestamp`: it fixes the divider's place in the timeline.
  rows[index] = { ...rows[index], ...carried } as CompactionRow;
  return { ...state, rows };
}

function onTurnFailed(
  state: TimelineState,
  error: string | undefined,
  timestamp?: string,
): TimelineState {
  const finalized = closeRunningTools(onTurnCompleted(state), "error");
  const row: TimelineRow = {
    kind: "error",
    id: nextRowId(),
    text: error || "turn failed",
    timestamp,
  };
  return { ...finalized, rows: [...finalized.rows, row] };
}

function onTurnCanceled(state: TimelineState, timestamp?: string): TimelineState {
  const finalized = closeRunningTools(onTurnCompleted(state), "canceled");
  const row: TimelineRow = { kind: "system", id: nextRowId(), text: "(canceled)", timestamp };
  return { ...finalized, rows: [...finalized.rows, row] };
}

function onError(
  state: TimelineState,
  message: string | undefined,
  timestamp?: string,
): TimelineState {
  const row: TimelineRow = { kind: "error", id: nextRowId(), text: message || "error", timestamp };
  return { ...state, rows: [...state.rows, row] };
}

function onUserMessage(
  state: TimelineState,
  text: string,
  images?: Array<{ mimeType?: string; data?: string }>,
  messageId?: string,
  timestamp?: string,
): TimelineState {
  // Reconcile against the optimistic row `Composer` inserted synchronously on Send (same
  // `clientMessageId`, echoed back verbatim by the daemon as this event's `messageId` — see
  // `packages/server/src/agent/agent-service.ts` `beginTurn`): confirm it in place instead of
  // appending a duplicate. No match (session-restore replay, or a `messageId` the daemon minted
  // itself) → append fresh, already-confirmed.
  if (messageId !== undefined) {
    const idx = state.rows.findIndex(
      (r) => r.kind === "user" && r.pending && r.clientMessageId === messageId,
    );
    if (idx !== -1) {
      const rows = state.rows.slice();
      const prev = rows[idx];
      if (prev?.kind === "user") {
        // The server's broadcast carries the canonical timestamp — prefer it over the
        // optimistic echo's client-clock guess.
        rows[idx] = {
          ...prev,
          text,
          images,
          pending: false,
          ...(timestamp !== undefined ? { timestamp } : {}),
        };
        return { ...state, rows };
      }
    }
  }
  const row: TimelineRow = {
    kind: "user",
    id: nextRowId(),
    text,
    images,
    clientMessageId: messageId,
    timestamp,
  };
  return { ...state, rows: [...state.rows, row] };
}

/**
 * An extension's custom message is one more row, in order. Like a tool call it closes the streaming
 * prose before it: a later delta must open a new row below it, not append above it.
 */
function onCustomMessage(
  state: TimelineState,
  event: Extract<AgentStreamEvent, { kind: "custom_message" }>,
  timestamp?: string,
): TimelineState {
  const finalized = finalizeStreamingRows(state);
  const row: TimelineRow = {
    kind: "custom",
    id: nextRowId(),
    customType: event.customType,
    text: event.text ?? "",
    ...(event.images !== undefined ? { images: event.images } : {}),
    ...(event.details !== undefined ? { details: event.details } : {}),
    ...(event.detailsCut !== undefined ? { detailsCut: event.detailsCut } : {}),
    timestamp,
  };
  return { ...finalized, rows: [...finalized.rows, row] };
}

/**
 * `queue_update` marks which user rows are still queued. With `steeringIds` present (a daemon
 * with `steeringControls`) the parallel id arrays say it exactly: a CONFIRMED row is queued iff
 * its `clientMessageId` is listed, in any window, whether or not this window sent it. A row still
 * pending (no `user_message` yet) keeps the flag it was inserted with. Without ids (an older
 * daemon) the queue is only raw strings: a queued row whose text no longer appears in `steering[]`
 * has been handed to the LLM, matched by exact text, best-effort.
 */
function onQueueUpdate(
  state: TimelineState,
  steering: readonly string[],
  steeringIds: readonly (string | null)[] | undefined,
  followUpIds: readonly (string | null)[] | undefined,
): TimelineState {
  const queuedIds =
    steeringIds === undefined
      ? undefined
      : new Set([...steeringIds, ...(followUpIds ?? [])].filter((id) => id !== null));
  let changed = false;
  const rows = state.rows.map((row) => {
    if (row.kind !== "user") return row;
    let queued: boolean;
    if (queuedIds !== undefined) {
      if (row.pending || row.clientMessageId === undefined) return row;
      queued = queuedIds.has(row.clientMessageId);
      if (queued === Boolean(row.queued)) return row;
    } else {
      if (!row.queued || steering.includes(row.text)) return row;
      queued = false;
    }
    changed = true;
    return { ...row, queued };
  });
  return changed ? { ...state, rows } : state;
}

/** A queued message was taken back before the agent read it: its row (pending or confirmed) goes. */
function onUserMessageRetracted(state: TimelineState, messageId: string): TimelineState {
  const rows = state.rows.filter((r) => !(r.kind === "user" && r.clientMessageId === messageId));
  return rows.length === state.rows.length ? state : { ...state, rows };
}

/** Apply one `AgentStreamEvent` to timeline state. Pure — no mutation of the input. */
export function applyStreamEvent(
  state: TimelineState,
  event: AgentStreamEvent,
  timestamp?: string,
): TimelineState {
  switch (event.kind) {
    case "turn_started":
      return onTurnStarted(state);
    case "user_message":
      return onUserMessage(state, event.text ?? "", event.images, event.messageId, timestamp);
    case "custom_message":
      return onCustomMessage(state, event, timestamp);
    case "assistant_message":
      return onAssistantMessage(state, event.text ?? "", event.final ?? false, timestamp);
    case "reasoning":
      return onReasoning(state, event.text ?? "", event.final ?? false, timestamp);
    case "tool_call":
      return onToolCall(state, event, timestamp);
    case "turn_completed":
      return onTurnCompleted(state);
    case "turn_failed":
      return onTurnFailed(state, event.error, timestamp);
    case "turn_canceled":
      return onTurnCanceled(state, timestamp);
    case "error":
      return onError(state, event.message, timestamp);
    case "queue_update":
      return onQueueUpdate(state, event.steering ?? [], event.steeringIds, event.followUpIds);
    case "user_message_retracted":
      return onUserMessageRetracted(state, event.messageId);
    case "compaction":
      return onCompaction(state, event, timestamp);
    default:
      return state; // unknown/future kind - ignore rather than throw (append-only wire contract)
  }
}

/** Replay a whole ordered event list (session restore / timeline hydration) into fresh state. */
export function replayEvents(
  events: readonly { event: AgentStreamEvent; timestamp?: string }[],
): TimelineState {
  return events.reduce(
    (state, { event, timestamp }) => applyStreamEvent(state, event, timestamp),
    EMPTY_TIMELINE,
  );
}

/**
 * Insert the local optimistic echo `Composer` renders synchronously on Send/Steer, before the
 * daemon's `create_agent_request`/`send_agent_prompt`/`steer_agent_request` round trip resolves.
 * Keyed by the same `clientMessageId` sent on the RPC — the eventual `user_message` broadcast
 * (`onUserMessage` above) reconciles this row in place by matching `pending` + `clientMessageId`,
 * so the row never duplicates once the server confirms it. `queued: true` marks a steered message
 * (cleared later by `onQueueUpdate` above); a normal send never sets it.
 */
export function addOptimisticUserMessage<S extends TimelineState>(
  state: S,
  clientMessageId: string,
  text: string,
  images?: Array<{ mimeType?: string; data?: string }>,
  queued?: boolean,
  timestamp?: string,
): S {
  const row: TimelineRow = {
    kind: "user",
    id: nextRowId(),
    text,
    images,
    clientMessageId,
    pending: true,
    queued,
    timestamp,
  };
  return { ...state, rows: [...state.rows, row] };
}

/**
 * Mark a still-pending optimistic row as failed — the request that was meant to confirm it (the
 * send, or the draft's `createAgent` before it) was refused or lost before any `user_message`
 * broadcast arrived (`composer-send.ts`). No-op if the row was already reconciled: the daemon
 * accepted the prompt after all (an answer lost with the connection, say) and its `user_message`
 * confirmed the row, which must not be turned back into a failed one.
 */
export function markUserMessageFailed<S extends TimelineState>(
  state: S,
  clientMessageId: string,
): S {
  const idx = state.rows.findIndex(
    (r) => r.kind === "user" && r.pending && r.clientMessageId === clientMessageId,
  );
  if (idx === -1) return state;
  const rows = state.rows.slice();
  const prev = rows[idx];
  if (prev?.kind !== "user") return state;
  rows[idx] = { ...prev, pending: false, failed: true };
  return { ...state, rows };
}

export { EMPTY_TIMELINE };
export type { TimelineState, TimelineRow };
