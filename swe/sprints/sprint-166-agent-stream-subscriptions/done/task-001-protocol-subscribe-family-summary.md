# Task 001 — Protocol: the stream subscription messages; `hello.agentStreams` removed — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- New schemas/types in `packages/protocol/src/messages.ts`: `agentStreamSubscribeRequestSchema`,
  `agentStreamSubscribeResponseSchema` (union: page / `unchanged` / refusal), `agentStreamSubscribeRefusalSchema`,
  `agentStreamUnsubscribeRequestSchema`, `agentStreamUnsubscribeResponseSchema`, consts
  `AGENT_STREAM_SUBSCRIPTIONS_MAX` (64) and `AGENT_STREAM_SUBSCRIBE_LIMIT_MAX` (500).
- `fetchAgentTimelineResponseSchema` gains required `timelineId` and `hasOlder`.
- Removed `helloSchema.agentStreams`, `daemonClientInfoSchema.agentStreams`, `SERVER_FEATURES.agentStreamsMode` and its COMPAT entry.
- Wire shape is flat (spec § B2): requests/responses carry `requestId?`; the page answer is
  `{ type, requestId?, ok: true, agentId, timelineId, items, seqStart, seqEnd: number|null, hasOlder }`.

## Files created / changed
| File | Change |
|------|--------|
| `packages/protocol/src/messages.ts` | new schemas; removed fields; `sessionMessageSchema` is now `z.union([sessionMessageUnionSchema, agentStreamSubscribeResponseSchema])` |
| `packages/protocol/src/client-capabilities.ts` (+ test) | `agentStreamsMode` removed |
| `packages/protocol/src/messages.envelopes.test.ts` | agentStreams tests replaced by "unknown hello field ignored" |
| `packages/protocol/src/session-messages.test.ts` | fetch fields, tests for the four messages |
| `packages/protocol/src/external-fixtures.test.ts` | `.optionsMap` read from `sessionMessageUnionSchema` (+ the subscribe response type) |
| `packages/protocol/AGENTS.md` | updated |

## How it satisfies the scope
Deviation: a discriminated union (zod 3) takes only plain objects, and the three answers share one `type`,
so the original union was renamed `sessionMessageUnionSchema` (exported) and `sessionMessageSchema` is the
union of it and the response schema. Behaviour of `safeParse` is unchanged for every other message. The only
`.optionsMap` consumer is the fixture test (adjusted).

## Build & test results
```
$ npm run build:protocol            -> success
$ npx vitest run packages/protocol  -> 382 passed, 1 failed
  failing: external-fixtures.test.ts fetch_agent_timeline_response.json (fixture lacks timelineId/hasOlder; task-007)
$ npx oxlint packages/protocol/src  -> clean
$ npx oxfmt packages/protocol/src/*.ts -> applied
$ rg -n "agentStreams|agentStreamsMode" packages/protocol/src -> none
```

## Acceptance criteria
- [x] Four messages parse via `sessionMessageSchema`; wrong limit, missing agentId, unknown error rejected (session-messages.test.ts)
- [x] Page answer without `timelineId`/`hasOlder` rejected; `unchanged` needs no `items`
- [x] `rg "agentStreams|agentStreamsMode" packages/protocol/src` finds nothing

## Follow-ups / TODO(verify)
- Fixtures (`hello.agentStreams.json`, `fetch_agent_timeline_response.json`, manifest) are task-007.
