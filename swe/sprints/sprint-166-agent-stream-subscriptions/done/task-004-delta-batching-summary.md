# Task 004 — Text and reasoning deltas are batched for 40 ms — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
`agent/stream-delta-batcher.ts`: `createStreamDeltaBatcher({ deliver, schedule? })` → `{ accept, flush }`, `STREAM_BATCH_MS = 40`,
unref'd timer started by the first held chunk. Implements § B6: continuing text chunks join (assistant of one `messageId`, or
reasoning); a `final` chunk delivers the batch at once with the joined text and `final: true`; any other event (or a chunk of another
message/kind) delivers the held text first. `executeTurn` routes the provider's events (after the canonical-`user_message` filter)
through one batcher per turn and calls `flush()` in the `finally` after `session.run` settles, i.e. before `recordTurnFailure` and `settleTurn`.

## Files changed
`packages/server/src/agent/stream-delta-batcher.ts` (+ `.test.ts`), `agent-service.ts`, `turn-delta-batching.test.ts` (turn level),
`packages/server/AGENTS.md`, `docs/agent-stream-events.md`, `swe/features/timeline-streaming.md`.

## Deviations
- The options have no `now`: the algorithm only needs the timer (an unused clock would be dead code). `schedule` is injectable.
- A steer `user_message` recorded while text is held can precede that text by up to 40 ms (noted in server AGENTS.md).

## Build & test results
```
$ npm run build:server                                   -> success
$ npx vitest run packages/protocol packages/server       -> 2374 passed, 1 failed
  failing: protocol external-fixtures.test.ts fetch_agent_timeline_response.json (fixture lacks timelineId/hasOlder; task-007)
$ npx oxlint / oxfmt --check on changed files            -> clean
```
No existing test counted one frame per mock chunk; none needed changing for batching.

## Acceptance criteria
- [x] 100 text deltas of one message within 30 ms -> one event with the joined text (batcher test, fake clock)
- [x] Deltas then a tool call -> text delivered before the tool call (batcher + turn test)
- [x] Deltas then a final chunk -> one event with the text and `final: true`, at once
- [x] Reasoning after held assistant text (or another messageId) -> held text delivered first as its own event
- [x] Turn ends while text is held -> rows: text, then the end row (`turn_failed` when `run` rejects); `agent_update` follows both
- [x] Mock-style turn: stored assistant row text equals the concatenation of the provider's deltas (turn test, 100 deltas, 1 frame)

## Follow-ups / TODO(verify)
- Live check of frame rate over a real Pi turn belongs to task-008.
