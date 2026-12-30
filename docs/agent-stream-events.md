# Agent stream events

`AgentStreamEvent` is the provider-neutral event union the daemon sends while an agent turn
runs — streamed text/thinking deltas, tool calls, and turn lifecycle transitions. It is the
payload of the `agent_stream` session message (`type: "agent_stream"`, wrapping `agentId`, `seq`,
`timestamp`, and `event`) and is also what a hydrated/replayed session timeline is built from
(`fetch_agent_timeline_request`). The schema lives in `packages/protocol/src/messages.ts` and is
**append-only** (root `AGENTS.md` invariant 1): existing kinds/fields are never removed or
narrowed, so an old client silently ignoring a new kind is a supported, expected behavior — see
`timeline/reducer.ts`'s `default` branch below.

## Where a turn starts and ends on the wire

`create_agent_request` and `send_agent_prompt` answer when the prompt is **accepted**
(`create_agent_response` / `agent_prompt_response`, `payload.agentId`), not when the turn ends; the
answer comes before the turn's first `agent_stream` frame (a connection receives an agent's frames
only while it is subscribed to it, see the next section; a `create` has no agent id to subscribe to
beforehand, so its connection subscribes after the answer and the snapshot holds the turn). The turn's outcome is its rows (a
failure ends in a `turn_failed` row with the reason) plus exactly one `agent_update` with status
`idle` or `error`. A slash command an extension handles inline has no `turn_*` rows; its
`agent_update idle` is the end signal. See `swe/features/agent-sessions.md` § Create — Answer.

## Who receives the frames

A session receives an agent's `agent_stream` frames only while it is subscribed to that agent:
`agent_stream_subscribe_request { agentId, limit?, known? }` registers it and answers, in one step,
with the newest `limit` projected items of the agent's timeline (`items`, `seqStart`, `seqEnd`,
`hasOlder`, `timelineId`), or `unchanged` (no `items`) when `known` is the timeline's id and last
sequence number, or a refusal (`not_found`, `too_many_subscriptions`: at most 64 per session).
The answer is on the wire before any frame of the subscription, so the page plus the frames after
it hold every recorded row exactly once; a frame's `seq` above the answer's `seqEnd` is new.
`agent_stream_unsubscribe_request { agentId }` stops them; closing the connection, or archiving or
deleting the agent, ends the subscription. A fork leaves the source's subscription alone (it creates a new agent). `agent_update`,
`agent_todos_update`, `agent_ui_*`, `agent_archived` and `agent_deleted`
still reach every session. An event nobody watches is recorded and never serialised.

## Wire event kinds — `AgentStreamEvent`

Discriminated on `kind` (`agentStreamEventSchema`, `messages.ts:258-305`). This is the **complete**
set the server can emit today:

| `kind`             | Fields                                          | Meaning                                                                 |
| ------------------ | ------------------------------------------------ | ------------------------------------------------------------------------ |
| `user_message`      | `messageId?`, `text?`, `images?`                  | Echo of a submitted user prompt                                          |
| `user_message_retracted` | `messageId` | A user message row that never reached the agent (an input hook handled it, or it was taken back from the queue): clients remove the row `messageId` names |
| `custom_message`    | `customType`, `text?`, `images?`, `details?`, `detailsCut?` | A message an extension added to the conversation (`pi.sendMessage`, `display: true`); markdown `text` with ANSI removed. `details` is the message's `details` as JSON, trimmed to 64 KiB like a tool result's (`detailsCut` lists the cuts), not ANSI-stripped, and absent when the message has none. `display: false` messages are never sent |
| `assistant_message` | `messageId?`, `text?`, `final?`                   | Streaming assistant text delta (several provider deltas when batched); `final: true` closes the block, may carry the batch's last text |
| `reasoning`          | `text?`, `final?`                                | Streaming thinking delta (batched like text); `final: true` closes the block, may carry the batch's last text |
| `tool_call`          | `callId?`, `parentCallId?`, `tool: ToolCallDetail`, `status?`, `partial?` | Tool invocation start/progress/completion; `parentCallId` = the calling `callId` of a nested call (absent for model-issued calls, no feature flag); `partial: true` = ephemeral in-flight output snapshot |
| `turn_started`       | `turnId?`                                        | Turn began                                                                |
| `turn_completed`     | `turnId?`                                        | Turn ended normally                                                      |
| `turn_failed`        | `turnId?`, `error?`                              | Turn ended in error                                                      |
| `turn_canceled`      | `turnId?`                                        | Turn was aborted/interrupted                                             |
| `error`              | `message?`                                       | Non-terminal error surfaced mid-stream                                   |
| `queue_update`       | `steering?: string[]`, `followUp?: string[]`, `steeringIds?: (string \| null)[]`, `followUpIds?: (string \| null)[]` | Pending steered/follow-up messages changed (**ephemeral**); `steeringIds[i]` / `followUpIds[i]` is the `messageId` Pi Studio queued `steering[i]` / `followUp[i]` under, `null` for a string it did not queue (an extension's); the daemon adds the id arrays to a provider's update |
| `compaction`         | `compactionId`, `phase`, `reason?`, `tokensBefore?`, `estimatedTokensAfter?`, `summary?`, `error?`, `willRetry?` | One context compaction, upserted by `compactionId`; `phase` is `started` → `completed`/`failed`/`canceled` |

`tool_call.status` is a free-form string, not a further-narrowed enum (append-only rule 4 in
`validation-conventions.md`). The Pi provider currently sends `"started"`, `"running"`,
`"completed"`, `"error"`.

## Ephemeral events (no `seq`, never persisted)

Two kinds are live-stream-only: a `tool_call` with `partial: true` (a superseded in-flight output
snapshot — `output` is the tool's accumulated output so far) and `queue_update`. Everything else is
persisted. `appendStreamEvent` (`packages/server/src/agent/agent-service.ts`) is the single rule
site: for these two it sends `agent_stream { agentId, timestamp, event }` to the agent's subscribers with a daemon-owned
`timestamp` and **no `seq`**, and never calls `timeline.append`, so they never appear in
`fetch_agent_timeline_request` pages. All other events are appended and sent with
`seq`/`timestamp` from the stored row. That is why `agent_stream.seq` is optional on the wire. The
persisted record of a tool call stays its start row + end row.

Partials are produced from Pi's `tool_execution_update`, whose `partialResult` is a per-tool
contract (replace vs. extend); only `bash` (accumulated snapshots) is verified, so a delta-style
tool would show only its latest chunk. Before sending, the Pi provider's
`createToolOutputCoalescer` (`providers/pi/tool-output-coalescer.ts`, called from
`PiAgentSession`'s `emit()`) throttles them per `callId`:

| Constant                   | Value | Effect                                                                        |
| -------------------------- | ----- | ------------------------------------------------------------------------------ |
| `PARTIAL_MIN_INTERVAL_MS`  | 200   | Leading + trailing edge, latest snapshot wins (≤5 partials/s per call)         |
| `PARTIAL_OUTPUT_CAP_BYTES` | 65536 | Wire `output` is tail-capped to the last 64 KiB; the end event is not capped here |

Partials are never recorded in the provider's replay history. Any non-partial event for a `callId`
(including the terminal `completed`/`error`) cancels that call's pending trailing flush, and a turn
terminal or session close cancels all of them, so no partial is delivered after its call's terminal
event.

`assistant_message.final` / `reasoning.final` exist so a renderer can close a block the instant the
model stops writing prose — before the (possibly large) tool-call payload streams, and long before
the terminal `turn_completed`, which can be minutes away. `packages/workbench` renders markdown
live for an open block (per-block, so the cost never scales with message length — see its
`timeline/streaming-split.ts`), and uses these markers to swap that split render for one canonical
full parse, complete with syntax highlighting, diagrams and math.

## Text batching

The daemon joins a turn's streamed text before it records and sends it (`createStreamDeltaBatcher`,
`packages/server/src/agent/stream-delta-batcher.ts`, one batcher per turn in front of
`appendStreamEvent`). Consecutive `assistant_message` chunks of one `messageId`, or `reasoning`
chunks, are held and delivered as **one event** at most `STREAM_BATCH_MS` (40 ms) after the first:
a `text`/`reasoning` frame may therefore carry several provider deltas, and a `final: true` frame
may carry text (the joined tail, delivered at once). Any other event — a tool call, a chunk of
another message, a turn end — delivers the held text first, so order is kept; when the run
settles, held text is delivered before the turn's end row and before the status settles. The stored
rows are unchanged (the store merges consecutive chunks into one row); a message spends fewer
sequence numbers. A client must not assume one frame per provider delta. Partial tool output keeps
its own 200 ms coalescer.

## `ToolCallDetail` — nested union

`tool_call.tool` is itself a discriminated union, normalized across providers
(`toolCallDetailSchema`, `messages.ts:225-254`):

| `kind`   | Fields                          |
| -------- | -------------------------------- |
| `shell`  | `command?`, `output?`            |
| `read`   | `path?`, `output?`               |
| `edit`   | `path?`, `diff?`, `output?`      |
| `write`  | `path?`, `output?`               |
| `search` | `query?`, `output?`              |
| `tool`   | `name`, `arguments?` (a JSON value), `argumentsCut?`, `output?`, `images?`, `imagesOmitted?`, `details?`, `detailsCut?` |

The first five are Pi's own tools only (`bash`/`powershell` → `shell`, `read`, `edit`, `write`, `grep`/`find` →
`search`, matched by exact name). Every other tool, extension tools included, is `tool`: `arguments` is the call's
arguments trimmed to a valid JSON value of at most 64 KiB (strings cut at 8 KiB, then the longest arrays shortened,
then fields dropped); `argumentsCut` lists each cut as a JSON Pointer `path` with `omittedBytes`, `omittedItems` or
`omittedFields`; `images` are at most 4 images of at most 1 MiB each from the result, with `imagesOmitted` counting the
rest; `details` is the finished call's result `details` (structured, JSON-serialisable only), trimmed by the same
rules as `arguments`, with `detailsCut` listing the cuts as JSON Pointers into it. Only the end event (and a reloaded
history row) carries them, never a start or partial event. `fetch` and `task` were removed (fixtures `formatVersion` 4).

`output` is only populated on the *end* event of a tool call (`tool_execution_end`) — the *start*
event has no result yet.

## Nested tool calls (`parentCallId`)

A tool call that another tool makes (Pi's `ctx.executeTool()`, e.g. a `codemode` script calling an
MCP tool) is a normal `tool_call` event with the optional `parentCallId` set to the calling call's
`callId`. Model-issued calls omit it; there is no feature flag, so a client that ignores the field
renders the nested call flat.

- **Live** (`providers/pi/event-mapper.ts`): Pi's `tool_execution_start|update|end` events carry
  `parentToolCallId` only on nested calls (Pi assigns ids `<calling id>/<n>`); the mapper copies it
  to `parentCallId`, including on ephemeral `partial` updates so the parent card grows live.
- **Hydration** (`providers/pi/session-hydration.ts`): Pi's session file records a calling tool's
  nested calls in the tool result message's `nestedCalls: {calls, complete}` and keeps no results.
  After the parent `toolResult` row, one `tool_call` row is rebuilt per recorded call: `callId =
  call.id`, `parentCallId = message.toolCallId`, `tool = mapToolCall({name, arguments})`, `status`
  `completed` for `"ok"` and `error` for every other status (`error`, `unfinished`, …), with the
  recorded error text (or `did not finish`) as `output`; there is no other output. An omitted
  `arguments` on a generic `tool` row becomes an empty-root
  `argumentsCut: [{path: "", omittedBytes: argumentsBytes}]`; a record with `complete: false`
  yields the calls it kept. Every rebuilt nested row takes the parent entry's timestamp.
- **Workbench**: `timeline/tool-grouping.ts` (`groupToolRows`) moves each tool row whose
  `parentCallId` names an existing tool row (and whose parent chain is acyclic) into that card's
  children; a missing parent or a cycle keeps the row flat. `ToolCard` renders the children inside
  the expanded card body as a collapsible list headed by the call count, recursively; nested
  `ask_user_question` and `show_figure` rows render their normal form/figure in place. MCP tool
  titles are `<server> › <tool>` (`mcp__<server>__<tool>` in `toolLabel`) and MCP tools (plus the
  resource tools `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`) show the
  `MCP` badge.

## Producer: the Pi provider mapper

`packages/server/src/agent/providers/pi/event-mapper.ts` (`createPiEventMapper`/`mapPiEvent`) is
the only producer today. It is **stateful**: it latches a turn's disposition off each low-level
`agent_end` and only emits the terminal `AgentStreamEvent` when Pi's `agent_settled` arrives —
Pi's run loop emits one `agent_end` per low-level run (a retryable error, compaction retry, or a
queued steering/follow-up message all loop into another run before the turn is actually done), so
`agent_end` is a per-run boundary, not the turn's terminal.

| Raw Pi event                                   | → `AgentStreamEvent`                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `agent_start`                                    | `turn_started`                                                                             |
| `agent_end`                                      | *(none)* — latches disposition from the last assistant message's `stopReason` (`error`→failed, `aborted`→canceled, else completed); swallowed entirely when `willRetry: true` |
| `agent_settled`                                  | terminal: `turn_canceled` when `aborted: true` (Pi ≥ 1.1.0, wins over the latch); otherwise from the latched disposition: `turn_completed` / `turn_failed` / `turn_canceled` |
| `message_update` (`assistantMessageEvent.type`) |                                                                                              |
| — `text_delta`                                   | `assistant_message` (streaming text)                                                       |
| — `text_end`                                     | `assistant_message` with `final: true`, no text                                            |
| — `thinking_delta`                               | `reasoning` (streaming)                                                                    |
| — `thinking_end`                                 | `reasoning` with `final: true`, no text                                                    |
| — `toolcall_end`                                 | `tool_call` (`status: "started"`)                                                           |
| — `error`                                        | `error`; also latches failed/canceled ahead of the eventual `agent_settled`                |
| `tool_execution_start`                           | `tool_call` (`status: "running"`)                                                           |
| `tool_execution_end`                             | `tool_call` (`status: event.isError ? "error" : "completed"`)                              |
| `tool_execution_update`                          | `tool_call` (`status: "running"`, `partial: true`) — `outputOf` reads `result.content ?? partialResult.content` |
| `tool_execution_start\|update\|end` (with `parentToolCallId`) | the same `tool_call` with `parentCallId = event.parentToolCallId` (nested calls only; see "Nested tool calls") |
| `compaction_start`                               | `compaction` (`phase: "started"`, fresh `compactionId`)                                     |
| `compaction_end`                                 | `compaction` (`phase: "canceled"` when `aborted`, `"completed"` with a `result`, else `"failed"`), same `compactionId` as the start |
| `queue_update`                                   | `queue_update` (ephemeral)                                                                  |
| `extension_error`                                | `error`                                                                                     |
| `error`                                          | `error`                                                                                     |

`mapToolCall()` in the same file maps a Pi tool payload's `toolName`/`args`/`result` to the
normalized `ToolCallDetail` kind above: Pi's built-in names by exact, case-sensitive match, everything else to
`kind: "tool"` with the name, the trimmed arguments (`providers/pi/tool-arguments.ts`) and the result's text and images.
`message_start`/`message_end` of a Pi `custom` message with `display: true` map to `custom_message`; a user
message Pi did not receive from a client (an extension's `sendUserMessage`) maps to a plain `user_message`.

### Ignored Pi events (no `AgentStreamEvent` produced)

`turn_start`, `turn_end`, `message_start`, `message_end`, `auto_retry_start`, `auto_retry_end` —
deliberately dropped, either handled elsewhere or not meaningful as a timeline event. Any other
unrecognized `type`/`kind` also maps to `null` (no event).

## Consumer: the workbench

Every `AgentStreamEvent` a session receives passes through one entry point,
`applyAgentStreamEvent()` (`packages/workbench/src/hooks/agent-stream-events.ts`), which does two
things per event:

**1. Timeline rendering (all 11 kinds handled).** Unconditionally calls
`sessionStore.applyStreamEvent()`, which forwards straight into
`timeline/reducer.ts`'s `applyStreamEvent()` — every kind has an explicit case:

| `kind`               | Reducer function      |
| --------------------- | ---------------------- |
| `turn_started`         | `onTurnStarted`        |
| `user_message`         | `onUserMessage`        |
| `assistant_message`    | `onAssistantMessage`   |
| `reasoning`             | `onReasoning`          |
| `tool_call`             | `onToolCall`           |
| `turn_completed`        | `onTurnCompleted`      |
| `turn_failed`           | `onTurnFailed`         |
| `turn_canceled`         | `onTurnCanceled`       |
| `error`                 | `onError`              |
| `queue_update`          | `onQueueUpdate`        |
| `compaction`            | `onCompaction`         |
| *(unknown/future kind)* | no-op — append-only tolerance |

**2. Side effects beyond rendering (a subset of kinds).** `applyAgentStreamEvent()`'s own switch
additionally drives session status and query-cache invalidation:

| `kind`                                                        | Side effect                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `turn_started`                                                   | session status → `"running"`                                               |
| `turn_completed`                                                  | session status → `"idle"`                                                  |
| `turn_failed`                                                     | session status → `"error"`                                                 |
| `turn_canceled`                                                   | session status → `"idle"`                                                  |
| `tool_call`, when `status === "completed"` and the tool mutates files | invalidates file/diff/changes queries (`invalidateAfterToolCompletion`) |
| `user_message`, `assistant_message`, `reasoning`, `error`, `queue_update` | none here — fully handled by the reducer above, no extra side effect  |
| `compaction`, when `phase === "completed"` with `estimatedTokensAfter` | seeds the post-compaction context estimate in the stats store (live-only) |

So the server's emitted set and the client's consumed set are the **same 11 kinds** — nothing is
emitted and dropped, nothing is expected but never sent. The only asymmetry is that a subset of
kinds *additionally* drives session status/query invalidation, while the rest only drive timeline
row rendering.

**Live tail (partial `tool_call`).** `onToolCall` upserts the tool row by `callId`; while the row is
`"running"`, each incoming non-empty `output` snapshot replaces the previous one (`partial` is not
copied onto the row). `features/chat/rows/ToolCard.tsx` expands a card by default while it is not
`completed` (so the body shows the streamed output, following the newest line) and collapses it on
completion; a card the user collapsed while `"running"` with output renders a live tail block — the
last `LIVE_TAIL_LINES` (12, `timeline/live-tail.ts`) lines of `output`. A terminal `completed`/`error` `tool_call`'s `output` is
authoritative: the reducer takes it verbatim (absent/empty included) rather than keeping the last
partial, so the live view equals a reload of the persisted start + end rows. On `turn_canceled` /
`turn_failed`, any tool row still `"running"` is closed to `"canceled"` (a client-local
`ToolCallStatus`, never on the wire) / `"error"`. Partials never trigger
`invalidateAfterToolCompletion` (it fires only on `status === "completed"`).

**Consumer: the CLI.** `pi-studio agent attach` (`packages/cli/src/agent-commands.ts`)
skips `tool_call` events with `partial: true` entirely, in both plain and `--json` modes (the guard
sits at the subscription site, before the `--json` branch). The fetch-based `agent logs` never sees
partials.

### Timeline rows (client-local render model, not wire events)

The reducer above folds `AgentStreamEvent`s into `TimelineRow`s
(`packages/workbench/src/timeline/row-model.ts`), rendered by `Timeline.tsx`:

| Row `kind`  | Rendered by      | Produced from                                                    |
| ------------ | ----------------- | -------------------------------------------------------------------- |
| `user`        | `UserRow`          | `user_message`                                                        |
| `assistant`   | `AssistantRow`     | `assistant_message`                                                   |
| `reasoning`   | `ReasoningRow`     | `reasoning`                                                            |
| `custom`      | `CustomMessageRow` | `custom_message`                                                        |
| `tool`        | `ToolCard`         | `tool_call`                                                            |
| `error`       | `ErrorRow`         | `error`                                                                |
| `system`      | `SystemRow`        | client-local synthetic row only — e.g. `onTurnCanceled` appends a `(canceled)` marker; never sent over the wire |

`ToolCard` renders all 6 `ToolCallDetail` kinds via `toolDetailText()` (`row-model.ts`): `shell` →
`command`, `read`/`write`/`edit` → `path`, `search` → `query`, `tool` → `name`; a `tool` card also shows an argument
preview in its header and Arguments, Output and Images sections.

## Adding a new event kind

1. Add the new `kind` as an additional branch to `agentStreamEventSchema` in
   `packages/protocol/src/messages.ts` — **never** remove or narrow an existing branch
   (`validation-conventions.md`).
2. Emit it from a provider mapper (e.g. `event-mapper.ts` for Pi) or wherever else it originates.
3. Add an explicit case to `timeline/reducer.ts`'s `applyStreamEvent()` — the `default` branch
   means an unhandled kind is silently dropped by an *old* client, not a bug, but a *new* kind
   needs its own row-producing case to actually render.
4. Add a case to `hooks/agent-stream-events.ts` only if the kind needs a session-status or
   query-cache side effect beyond rendering a row.
5. Decide persisted vs. ephemeral. The default is persisted (appended to the timeline, sent to the
   sessions subscribed to the agent with `seq`). A live-only kind must be added to the ephemeral condition in `appendStreamEvent`
   (`packages/server/src/agent/agent-service.ts`) — the single rule site — and, if a provider
   emits it in bulk, throttled before it gets there (as `tool-output-coalescer.ts` does for
   partials). Also check the CLI's `agent attach` subscription site, which prints one line
   per received event.
