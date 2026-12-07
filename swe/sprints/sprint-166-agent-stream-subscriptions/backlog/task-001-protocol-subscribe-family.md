# Task 001 — Protocol: the stream subscription messages; `hello.agentStreams` removed

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire has the four `agent_stream_subscribe` / `unsubscribe` messages and the two new timeline page
fields, and no longer has `hello.agentStreams` or the `agentStreamsMode` feature.

## Context / why
Today a connection chooses "all streams or none" once, in `hello`. Part B replaces that with one
subscription per watched agent. This is a breaking change by decision (no compatibility path); the
fixtures and their changelog follow in task-007.

## Scope references
- `swe/features/daemon-performance.md` § B1, B2, P3, P4
- `packages/protocol/src/messages.ts` (`helloSchema` `agentStreams` `:65`, `agentStreamSchema` `:389`,
  `fetchAgentTimelineResponseSchema` `:417`, `daemonClientInfoSchema` `agentStreams` `:1406`, the
  `sessionMessageSchema` union)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES.agentStreamsMode` `:71`, its `COMPAT`
  entry `:131`), `client-capabilities.test.ts`, `messages.envelopes.test.ts`, `session-messages.test.ts`
- `packages/protocol/AGENTS.md`

## What to build
- Schemas and inferred types, added to the session union:
  `agentStreamSubscribeRequestSchema` `{ type, requestId?, agentId, limit?: int 0..500, known?: { timelineId, seqEnd: number | null } }`;
  `agentStreamSubscribeResponseSchema`: a union of the page answer, the `unchanged` answer and the refusal
  (§ B2 table); `agentStreamUnsubscribeRequestSchema` `{ agentId }`; `agentStreamUnsubscribeResponseSchema`
  `{ ok: true }`.
- `fetchAgentTimelineResponseSchema`: `timelineId: string` and `hasOlder: boolean`.
- Remove `helloSchema.agentStreams`, `SERVER_FEATURES.agentStreamsMode` with its `COMPAT` entry, and
  `daemonClientInfoSchema.agentStreams`. `hello` stays `.passthrough()`: an old client's field is ignored,
  not rejected.
- Tests: valid and invalid shapes of each new message (limit bounds, `seqEnd: null`, a refusal without
  `items`); the removed members' tests go; `packages/protocol/AGENTS.md` updated.

## Out of scope
The fixture files and `manifest.json` (task-007). `hasHistory` on `list_agents_response` (sprint 167).

## Acceptance criteria
- [ ] Each of the four messages parses through `sessionMessageSchema` and rejects a wrong `limit`, a
      missing `agentId` and an unknown `error`.
- [ ] A page answer without `timelineId` or `hasOlder` is rejected; an `unchanged` answer needs no `items`.
- [ ] `rg -n "agentStreams|agentStreamsMode" packages/protocol/src` finds nothing.

## Test / verification plan
- `npx vitest run packages/protocol` (the fixture tests fail on `hello.agentStreams.json` until task-007:
  expected, state it in the summary; every other test passes).
- `npm run build:protocol`

## Notes
`packages/server`, `packages/client` and `desktop/crates/transfer` still reference the removed members
after this task; they stop compiling against the new protocol build until task-003, task-005 and task-007.
In a shared tree, land this task together with task-003 before any package build beyond `protocol`.
