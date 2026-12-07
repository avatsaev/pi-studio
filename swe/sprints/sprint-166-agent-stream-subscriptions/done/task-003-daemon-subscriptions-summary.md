# Task 003 — The daemon sends an agent's stream to its subscribers only — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `agent/agent-stream-subscriptions.ts` (`AgentStreamSubscriptions`): subscribers per agent, entries under
  `SessionSubscriptions` key `agent_stream:<agentId>`, cap 64 per session (`isFull`), `dropAgent`.
- `agent/agent-stream-rpc.ts` (`registerAgentStreamHandlers`), registered in both bootstraps. The handler sends the
  answer itself and registers in the same synchronous step (returning it would let a frame recorded in the microtask
  gap overtake it); refusals are returned (`not_found`, `too_many_subscriptions`), never `rpc_error`.
  `limit` 0 / empty store: empty page, `seqStart = lastSeq + 1` (0 when empty), `seqEnd` = store's last seq or `null`.
- `appendStreamEvent(agentId, timeline, event, streams)`: appends, then serialises once and sends to `streams.of(id)`;
  nothing is serialised with no subscriber. `AgentService`, `SessionOperationsService` (steer row now goes through
  `appendStreamEvent`; `handleSteer` lost its unused `getSessions` param) and `SlashCommandOperationsService` take a required `streams` dep.
- Removed `AgentStreamMode`, `agentStreamRecipients`, `Session.agentStreams`, the `hello` plumbing (direct + relay) and the
  `daemon_status` `agentStreams` member. Both bootstraps drop an agent's subscribers on archive/delete (`manager.subscribe`)
  and dispose subscriptions with the session (`disposeSession` / `onSessionClose`, relay sessions included).
- Tests: registry unit tests, handler tests (page/unchanged/refusals/cap/refresh/answer-before-frame/invalid request),
  delivery tests (A subscribed, B not; steer row; closed session; no `JSON.stringify` without subscriber), dev-daemon e2e
  (subscribe mid-stream, unchanged, fork), a relay e2e in `bootstrap.test.ts`. `test-support/stream-sink.ts`
  (`noStreams`, `watchAllStreams`) and `TestClient.subscribeStream`; ~20 existing test files migrated.
  `agent-stream-mode.test.ts` deleted (its subject is gone; the new tests cover its cases).

## Files created / changed (summary)
`packages/server/src/agent/{agent-stream-subscriptions,agent-stream-rpc}.ts` (+ tests), `agent-service.ts`,
`session-operations.ts`, `slash-command-operations.ts`, `ws/session.ts`, `ws/ws-server.ts`, `daemon/{bootstrap,dev-bootstrap,relay-sessions}.ts`,
`observability/daemon-status-service.ts`, `test-support/{stream-sink,daemon-test-client,external-fixtures-scenario}.ts`, many tests;
docs: `packages/server/{AGENTS,README}.md`, `docs/agent-stream-events.md`, root `AGENTS.md` (sprint-098 bullet marked replaced).

## Build & test results
```
$ npm run build:protocol && npm run build:server           -> success
$ npx vitest run packages/protocol packages/server         -> 2359 passed, 1 failed
  failing: protocol external-fixtures.test.ts fetch_agent_timeline_response.json (fixture lacks timelineId/hasOlder; task-007)
$ npx oxlint / oxfmt --check on changed files               -> clean
$ rg -n "agentStreams|agentStreamRecipients" packages/server/src packages/protocol/src -> no match
```

## Acceptance criteria
- [x] A subscribed to X, B not: `agent_stream` to A only, `agent_update` to both (agent-stream-subscriptions.test.ts, e2e)
- [x] Subscribe mid-stream: page + later frames hold every row exactly once, in order (daemon e2e; handler test for no gap)
- [x] `known` matching → `unchanged` without `items`; other id / number → page
- [x] Unknown/archived → `not_found`, nothing registered; 65th → `too_many_subscriptions`
- [x] Closed session: subscriptions gone, nothing sent (unit + relay e2e)
- [x] No subscriber: appended, `JSON.stringify` not called
- [x] Steer `user_message` row via the same path
- [x] `rg` finds nothing

## Follow-ups / TODO(verify)
- Red until later tasks: `fetch_agent_timeline_response.json` fixture (task-007); `packages/client`, `packages/cli`,
  `desktop/crates/transfer` still reference `agentStreams`/`agentStreamsMode` (tasks 005-007). Not run here.
- Deviation: the subscribe handler answers by `session.send` and returns `undefined` (see above) instead of returning the answer.
- Deviation: `sessionMessageSchema` is a union of `sessionMessageUnionSchema` and the subscribe response (task 001).
