# Task 004 — Text and reasoning deltas are batched for 40 ms

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent service)
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-003

## Goal
A streamed answer reaches clients in at most 25 frames a second per agent instead of one frame per token.

## Context / why
`event-mapper.ts` turns each Pi `text_delta` into one event, and each event is one appended sequence
number and one frame of about 170 bytes for a few characters of text. Over the relay each frame is also
sealed and forwarded. The store already merges consecutive chunks into one row (`mergeChunk`), so batching
before the append changes no stored text.

## Scope references
- `swe/features/daemon-performance.md` § B6, P8, § Error handling (the two batching rows)
- `packages/server/src/agent/agent-service.ts` (`executeTurn`'s subscription, `appendStreamEvent`,
  `isTurnEnd`, `recordTurnFailure`, `settleTurn`)
- `packages/server/src/agent/timeline-store.ts` (`mergeChunk`: the continuation rule to mirror)
- `packages/server/src/agent/providers/pi/tool-output-coalescer.ts` (the injectable clock and timer pattern)
- `docs/agent-stream-events.md`, `swe/features/timeline-streaming.md`

## What to build
- `agent/stream-delta-batcher.ts`: `createStreamDeltaBatcher({ deliver, now?, schedule? })` with
  `accept(event)` and `flush()`, implementing § B6. `STREAM_BATCH_MS = 40`. Unref'd timer.
- `executeTurn` routes the provider's events through one batcher per turn and flushes it when `run`
  settles or rejects, before `recordTurnFailure` and `settleTurn`.
- `docs/agent-stream-events.md` and `timeline-streaming.md`: a delta frame may carry several provider
  deltas; a `final` frame may carry text.

## Out of scope
Partial tool output (its own coalescer). Compaction's subscription window (no text deltas).

## Acceptance criteria
- [ ] Given 100 text deltas of one message within 30 ms, one event is delivered, with the joined text.
- [ ] Given deltas, then a `tool_call`, the text is delivered before the tool call.
- [ ] Given deltas then a `final` chunk, one event with the text and `final: true` is delivered at once.
- [ ] Given a reasoning chunk after held assistant text (or another `messageId`), the held text is
      delivered first as its own event.
- [ ] Given a turn that ends while text is held, the timeline's last rows are the text, then the turn's
      end row; the `agent_update` follows both.
- [ ] Given a mock turn, the stored assistant row's text equals the concatenation of the provider's deltas.

## Test / verification plan
- Unit tests with a fake clock for the batcher; one turn-level test in the agent service tests.
- `npx vitest run packages/server/src/agent`
- `npm run build:server`

## Notes
The batch delays text by at most 40 ms. Tests elsewhere that count one `agent_stream` frame per mock chunk
change; the mock's `#stream` and normal turns emit several chunks within a tick.
