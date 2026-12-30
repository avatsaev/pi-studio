import { randomUUID } from "node:crypto";

import { stripAnsi } from "@av-pi-studio/protocol";
import type { AgentStreamEvent, ToolCallDetail } from "@av-pi-studio/protocol";

import { customMessageEvent, imagesOf, textOf } from "./message-content.js";
import { SHAKE_MARKER_TYPE } from "./session-shake.js";
import { shakeDividerEvent } from "./shake-divider.js";
import { pickImages, trimJson } from "./tool-arguments.js";

/**
 * Maps raw Pi RPC events → provider-neutral `AgentStreamEvent`s, and Pi tool calls →
 * `ToolCallDetail` kinds (features/agent-sessions.md § Stream events). The exact Pi event schema is
 * TODO(verify); this mapper tolerates `type`/`kind` discriminants and common field names.
 */

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

const COMPACTION_REASONS = ["manual", "threshold", "overflow"] as const;

/**
 * A tool payload's `content`. Pi reports a tool's content under two keys depending on the event:
 * `result.content` on `tool_execution_end`, and `partialResult.content` on `tool_execution_update`
 * (update events carry no `result`; Pi `docs/json.md` § tool events). One reader for both — `result`
 * wins when present.
 */
function contentOf(tool: Record<string, unknown>): unknown {
  return asRecord(tool.result).content ?? asRecord(tool.partialResult).content;
}

/** The content's text blocks joined, ANSI escape sequences removed; `undefined` when there is none. */
function outputOf(tool: Record<string, unknown>): string | undefined {
  const content = contentOf(tool);
  if (!Array.isArray(content)) return undefined;
  const text = stripAnsi(textOf(content));
  return text || undefined;
}

/**
 * `parentToolCallId` of a Pi tool event: set only on the `tool_execution_start|update|end` events a
 * nested call emits (a call another tool made through `ctx.executeTool()`, e.g. from a codemode
 * script — Pi `dist/core/nested-tool-calls.js`), absent on model-issued calls. Verified live on Pi
 * 1.11.0 (T6 probe, `packages/server/docs/mcp-servers-live-results.md` § T6): the nested events
 * carry it, the calling tool's own events do not, and nested ids are `<calling id>/<n>`.
 */
function parentCallIdOf(event: Record<string, unknown>): string | undefined {
  return str(event.parentToolCallId);
}

/** Tools whose result images are for the model only: the mapper carries neither `images` nor `imagesOmitted`. */
const NO_IMAGE_TOOLS: ReadonlySet<string> = new Set(["show_figure"]);

/**
 * Map a Pi tool-call payload to a normalized `ToolCallDetail`. Accepts a
 * `tool_execution_start`-shaped record (`toolName` + `args`), a `tool_execution_update`-shaped one
 * (`toolName` + `args` + `partialResult`), a `tool_execution_end`-shaped one (`toolName` +
 * `result`, no `args`) and the hydrated forms of the same. Only Pi's own tool names map to a
 * built-in kind, matched exactly and case-sensitively (features/extension-tool-calls.md § Name
 * mapping); every other name is a `tool` carrying its arguments (trimmed to stay valid JSON) and,
 * from the end of the call on, the images of its result. For `edit`, the human-readable unified
 * `patch` is only present on the *end* event under `result.details.patch`, so it is pulled from
 * there when args carry no diff. `output` (tool stdout/result text) follows the event: absent on
 * `start` events (no `result` or `partialResult` yet, so `outputOf` yields `undefined` — correct),
 * the output *so far* on `update` events (`partialResult`), and the final output on `end` events
 * (`result`).
 */
export function mapToolCall(raw: unknown): ToolCallDetail {
  const tool = asRecord(raw);
  const name = str(tool.name) ?? str(tool.tool) ?? str(tool.toolName) ?? "";
  const rawInput = tool.input ?? tool.arguments ?? tool.args;
  const input = asRecord(rawInput);
  const resultDetails = asRecord(asRecord(tool.result).details);
  const output = outputOf(tool);
  switch (name) {
    case "bash":
    case "powershell":
      return { kind: "shell", command: str(input.command), output };
    case "read":
      return { kind: "read", path: str(input.path), output };
    case "edit":
      return {
        kind: "edit",
        path: str(input.path),
        diff:
          str(input.diff) ??
          str(input.patch) ??
          str(resultDetails.patch) ??
          str(resultDetails.diff),
        output,
      };
    case "write":
      return { kind: "write", path: str(input.path), output };
    case "grep":
    case "find":
      return { kind: "search", query: str(input.pattern), output };
    default: {
      const detail: Extract<ToolCallDetail, { kind: "tool" }> = { kind: "tool", name };
      if (rawInput !== undefined) {
        const trimmed = trimJson(rawInput);
        detail.arguments = trimmed.value;
        if (trimmed.cuts) detail.argumentsCut = trimmed.cuts;
      }
      if (output) detail.output = output;
      // Images ride the result only (never an update's partial result).
      if (tool.result !== undefined) {
        const result = asRecord(tool.result);
        const rawDetails: unknown = result.details;
        if (rawDetails !== undefined && JSON.stringify(rawDetails) !== undefined) {
          const trimmedDetails = trimJson(rawDetails);
          detail.details = trimmedDetails.value;
          if (trimmedDetails.cuts) detail.detailsCut = trimmedDetails.cuts;
        }
        // `show_figure`'s result carries the model's look: it belongs to the model, never to a client (P10).
        if (!NO_IMAGE_TOOLS.has(name)) {
          const { images, omitted } = pickImages(result.content);
          if (images) detail.images = images;
          if (omitted) detail.imagesOmitted = omitted;
        }
      }
      return detail;
    }
  }
}

/** Turn-terminal disposition, latched off each `agent_end` and emitted at `agent_settled`. */
type Disposition = "completed" | "failed" | "canceled";

export interface PiEventMapper {
  /** Map one raw Pi event to an `AgentStreamEvent`, or `null` if it produces no stream event. */
  map(raw: unknown): AgentStreamEvent | null;
}

/**
 * Stateful Pi event mapper (features/agent-sessions.md § Stream events).
 *
 * Real Pi RPC events (docs/rpc.md): `agent_start`/`agent_end`, `turn_start`/`turn_end`,
 * `message_update` (carrying an `assistantMessageEvent` delta), `tool_execution_start|update|end`,
 * etc.
 *
 * Pi's session run loop emits ONE `agent_end` **per low-level run** — a retryable error,
 * overflow-compaction, or a queued steering/follow-up message all loop into another run before
 * the turn is actually done — and exactly one `agent_settled` at the true end. An `agent_end` is
 * therefore a per-run boundary, not the turn's terminal: this mapper latches the disposition it
 * implies (honouring `willRetry`) and only emits the terminal `turn_completed`/`turn_failed`/
 * `turn_canceled` when `agent_settled` arrives — mirroring the `stopReason` refinement
 * `session-hydration.ts` applies when replaying a persisted session.
 */
export function createPiEventMapper(): PiEventMapper {
  let disposition: Disposition = "completed";
  let error: string | undefined;

  const latch = (next: Disposition, nextError?: string): void => {
    disposition = next;
    error = nextError;
  };

  /** Id of the compaction between `compaction_start` and its `compaction_end`, if any. */
  let openCompactionId: string | undefined;

  return {
    map(raw: unknown): AgentStreamEvent | null {
      const event = asRecord(raw);
      const type = str(event.type) ?? str(event.kind);
      if (!type) return null;

      switch (type) {
        // ── Run / turn boundaries ──
        case "agent_start":
          latch("completed");
          return { kind: "turn_started" };
        case "agent_end": {
          // Auto-retry (docs/rpc.md `agent_end.willRetry`): Pi will run again before the turn
          // ends — this run's outcome does not (yet) reflect the turn's outcome.
          if (event.willRetry === true) return null;
          // `event.messages` carries every `AgentMessage` produced by this low-level run. Its
          // FINAL entry's `stopReason` is the same field `session-hydration.ts` reads back out of
          // Pi's persisted JSONL on restore — mirror that mapping here so a failed/aborted run is
          // latched exactly as it would be reported after a reload.
          const messages: Record<string, unknown>[] = Array.isArray(event.messages)
            ? event.messages.map(asRecord)
            : [];
          const last = messages.findLast((m) => m.role === "assistant") ?? {};
          const stopReason = str(last.stopReason);
          if (stopReason === "error") {
            latch("failed", str(last.errorMessage) ?? "error");
          } else if (stopReason === "aborted") {
            latch("canceled");
          } else {
            latch("completed");
          }
          return null;
        }
        case "agent_settled": {
          // The true terminal (docs/json.md § Agent and turn events: Pi will not continue
          // automatically through retry, compaction retry, or queued follow-up messages past this).
          // `aborted` (Pi ≥ 1.1.0) is authoritative for a user abort and wins over the latch: an
          // abort landing between runs — during an auto-retry backoff or a compaction — produces
          // no `stopReason: "aborted"` message to latch, so the latch alone would misreport it.
          const result: AgentStreamEvent =
            event.aborted === true || disposition === "canceled"
              ? { kind: "turn_canceled" }
              : disposition === "failed"
                ? { kind: "turn_failed", error: error ?? "error" }
                : { kind: "turn_completed" };
          latch("completed");
          return result;
        }

        // ── Streaming assistant deltas ──
        case "message_update": {
          const delta = asRecord(event.assistantMessageEvent);
          const dtype = str(delta.type);
          if (dtype === "text_delta") return { kind: "assistant_message", text: str(delta.delta) };
          if (dtype === "thinking_delta") return { kind: "reasoning", text: str(delta.delta) };
          // Block-close markers. Emitted the instant the model stops writing prose — before it
          // streams whatever comes next (a large tool-call payload can take seconds) and long
          // before `agent_end`. Clients use these to finalize the row; see `assistant_message.final`.
          if (dtype === "text_end") return { kind: "assistant_message", final: true };
          if (dtype === "thinking_end") return { kind: "reasoning", final: true };
          if (dtype === "toolcall_end") {
            const tc = asRecord(delta.toolCall);
            return {
              kind: "tool_call",
              callId: str(tc.id),
              tool: mapToolCall(tc),
              status: "started",
            };
          }
          if (dtype === "error") {
            // Streaming-error path that can precede `agent_end` (e.g. a mid-stream provider
            // disconnect) — latch it too so a settle that follows without a clear `stopReason`
            // still reports the right disposition. Still surfaced live as a non-terminal `error`
            // event.
            const reason = str(delta.reason) ?? "error";
            if (reason === "aborted") latch("canceled");
            else latch("failed", reason);
            return { kind: "error", message: reason };
          }
          return null;
        }

        // ── Tool execution ──
        case "tool_execution_start": {
          const parentCallId = parentCallIdOf(event);
          return {
            kind: "tool_call",
            callId: str(event.toolCallId),
            ...(parentCallId ? { parentCallId } : {}),
            tool: mapToolCall(event),
            status: "running",
          };
        }
        // In-flight output snapshot. Ephemeral (`partial: true`): the mapper stays stateless and
        // forwards exactly the text Pi sent — never concatenating successive updates; rate control
        // and ordering against the terminal event live in `PiAgentSession` (tool-output-coalescer).
        // Ephemeral in-flight output snapshot; a nested call's updates carry `parentCallId` too
        // (features/mcp-servers.md § Timeline): the parent row must grow live, not only at the end.
        case "tool_execution_update": {
          const parentCallId = parentCallIdOf(event);
          return {
            kind: "tool_call",
            callId: str(event.toolCallId),
            ...(parentCallId ? { parentCallId } : {}),
            tool: mapToolCall(event),
            status: "running",
            partial: true,
          };
        }
        case "tool_execution_end": {
          const parentCallId = parentCallIdOf(event);
          return {
            kind: "tool_call",
            callId: str(event.toolCallId),
            ...(parentCallId ? { parentCallId } : {}),
            tool: mapToolCall(event),
            status: event.isError ? "error" : "completed",
          };
        }

        // ── Messages Pi adds to the conversation ──
        // `message_end` carries the complete message; `message_start` the same one, so it maps to
        // nothing. An assistant message streams through `message_update` and a tool result through
        // `tool_execution_end`, so only the other two roles come out here: a user message (the
        // client's own prompt or steer, which the recorder matches to what it already recorded, or one
        // an extension injected) and a custom message (an extension's `pi.sendMessage`), which a
        // client sees only when the extension asked for it to be displayed.
        case "message_end": {
          const message = asRecord(event.message);
          if (message.role === "user") {
            return {
              kind: "user_message",
              text: textOf(message.content),
              images: imagesOf(message.content),
            };
          }
          if (message.role === "custom" && message.display === true) {
            return customMessageEvent(
              str(message.customType) ?? "",
              message.content,
              message.details,
            );
          }
          return null;
        }

        // ── Steering / follow-up queue ──
        case "queue_update": {
          const steering = Array.isArray(event.steering)
            ? event.steering.filter((m): m is string => typeof m === "string")
            : [];
          const followUp = Array.isArray(event.followUp)
            ? event.followUp.filter((m): m is string => typeof m === "string")
            : [];
          return { kind: "queue_update", steering, followUp };
        }

        // ── Errors ──
        // Pi answers a `prompt` it refuses before any run starts (no model, no credential, a
        // compaction running) with a failed response and nothing else: no `agent_start`, no
        // `agent_settled`. The transport hands that response over only when no request was
        // waiting for it (a notified `prompt` has no id), and it is the turn's whole outcome.
        case "response":
          return event.success === false && event.command === "prompt"
            ? { kind: "turn_failed", error: str(event.error) ?? "prompt refused" }
            : null;
        case "extension_error":
          return { kind: "error", message: str(event.error) };
        case "error":
          return { kind: "error", message: str(event.message ?? event.error) };

        // ── Context compaction (manual + automatic) ──
        // Pi emits `compaction_start {reason}` and `compaction_end {reason, result?, aborted,
        // willRetry, errorMessage?}`; the mapper mints one id per compaction so the two halves
        // upsert a single timeline row. Every failure path inside Pi's `compact()` emits an end
        // (no `result`, `errorMessage`) before throwing, so an end always closes the row.
        case "compaction_start": {
          openCompactionId = randomUUID();
          const reason = COMPACTION_REASONS.find((r) => r === event.reason);
          return {
            kind: "compaction",
            compactionId: openCompactionId,
            phase: "started",
            ...(reason ? { reason } : {}),
          };
        }
        case "compaction_end": {
          const compactionId = openCompactionId ?? randomUUID();
          openCompactionId = undefined;
          const reason = COMPACTION_REASONS.find((r) => r === event.reason);
          const base = { kind: "compaction" as const, compactionId, ...(reason ? { reason } : {}) };
          if (event.aborted === true) return { ...base, phase: "canceled" };
          if (event.result && typeof event.result === "object") {
            const result = asRecord(event.result);
            return {
              ...base,
              phase: "completed",
              tokensBefore:
                typeof result.tokensBefore === "number" ? result.tokensBefore : undefined,
              estimatedTokensAfter:
                typeof result.estimatedTokensAfter === "number"
                  ? result.estimatedTokensAfter
                  : undefined,
              summary: str(result.summary),
              ...(event.willRetry === true ? { willRetry: true } : {}),
            };
          }
          // Pi formats its own failure text as `Compaction failed: <cause>` (manual) or
          // `Auto-compaction failed: <cause>` (automatic), and the web client's row label already
          // says "Compaction failed" - so carry only the cause. Other texts, e.g. `Context overflow
          // recovery failed: ...`, say something the label does not and pass through untouched.
          const cause = str(event.errorMessage)
            ?.replace(/^(?:auto-)?compaction failed:?\s*/i, "")
            .trim();
          return {
            ...base,
            phase: "failed",
            ...(cause ? { error: cause } : {}),
          };
        }

        // ── Entries an extension's turn-end drafts commit ──
        // Pi announces each committed draft as one `entry_appended` with the full entry, before the turn's
        // `turn_end` (swe/features/context-shake.md § Ground truth, P3). The only one that is a row is the
        // marker an automatic shake writes last: its divider, as hydration rebuilds it from the file.
        // `compaction` entries are not announced this way (`compaction_start` / `compaction_end` are).
        case "entry_appended": {
          const entry = asRecord(event.entry);
          if (entry.type !== "custom" || entry.customType !== SHAKE_MARKER_TYPE) return null;
          return shakeDividerEvent(str(entry.id), entry.data);
        }

        // ── Ignored (handled elsewhere / not surfaced as timeline events) ──
        // `auto_retry_end` left Pi's *declared* session-event union in 0.85.0 but the shipped
        // bundle still emits it, so the case stays. This switch is on a loose `string`, not Pi's
        // union, so a `.d.ts` removal cannot break the build — verify against
        // `dist/bundle/chunks/` before deleting a case here.
        case "turn_start":
        case "turn_end":
        case "message_start":
        case "auto_retry_start":
        case "auto_retry_end":
          return null;

        default:
          return null;
      }
    },
  };
}

/**
 * Stateless convenience wrapper — maps a single event through a **fresh** mapper instance. Fine
 * for one-off/unit assertions of turn-agnostic events (`agent_start`, `message_update`,
 * `tool_execution_start|update|end`, `queue_update`, unknown types). It cannot report a turn's
 * terminal event on its own: since disposition is latched from a *prior* `agent_end` in the same
 * session, a lone `agent_end`/`agent_settled` call here always sees fresh (`"completed"`) state.
 * Callers observing a full turn lifecycle (e.g. `PiAgentSession`) MUST use `createPiEventMapper()`
 * and reuse one instance for the session's lifetime.
 */
export function mapPiEvent(raw: unknown): AgentStreamEvent | null {
  return createPiEventMapper().map(raw);
}
