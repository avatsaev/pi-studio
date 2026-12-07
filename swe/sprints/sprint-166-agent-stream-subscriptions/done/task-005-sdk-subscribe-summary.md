# Task 005 — SDK: `timeline.subscribe` subscribes on the daemon — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `packages/client/src/agent-stream.ts`: `AgentStreamHub` (one per `DaemonClient`, a `WeakMap`), one daemon
  subscription per agent shared by local subscribers; `limit` = largest among them, `known`, `onSnapshot`;
  remembered `{ timelineId, seqEnd }` from answers and frames; resubscribes with `known` when the connection
  opens again, without `known` on `agent_timeline_reset` (frames in between dropped, the page covers them);
  drops a frame whose `seq` is not above the remembered one; `agent_stream_unsubscribe_request` with the last
  local `unsubscribe`; a subscription made while not open is requested on open (and a request lost to a socket
  close is asked again). `AgentStreamError` (`code`: `not_found` | `too_many_subscriptions`),
  `AgentStreamSnapshot`, `AgentStreamSubscription { ready, unsubscribe }`, `AgentStreamSubscribeOptions`.
- `timeline.subscribe(handler, opts?)` returns `AgentStreamSubscription`; `timeline.fetch` already returns the
  protocol's `FetchAgentTimelineResponse`, which carries `timelineId`/`hasOlder` since task-001.
- `DaemonClientOptions.agentStreams` and the `hello` member removed (and its test).
- Scripted daemon: per-agent timeline (id + seq rows), `agent_stream` only for subscribed agents (as the daemon),
  answers subscribe (page / `unchanged` / `not_found`) and unsubscribe; `emit`, `resetTimeline`, `subscribed`;
  `hello`/`drop()` clear subscriptions; `fetch` answers `timelineId`.
- Workbench call sites: `use-agent-stream.ts` returns `subscription.unsubscribe`; `use-session-resync.ts` calls
  `.unsubscribe()`; `use-session-resync.test.ts` mock returns the new shape. No behaviour change.
- Docs: `packages/client/AGENTS.md` (layout, options, subscribe row, new § Agent stream subscriptions, scripted
  daemon), `packages/client/README.md`. Workbench docs: nothing documented changed.

## Files created / changed
| File | Change |
|------|--------|
| `packages/client/src/agent-stream.ts` | created |
| `packages/client/src/index.ts`, `pistudio-client.ts`, `daemon-client.ts` | modified |
| `packages/client/src/test-support/scripted-daemon.ts` | modified |
| `packages/client/src/pistudio-client.test.ts`, `daemon-client.test.ts` | tests added / removed (agentStreams hello) |
| `packages/workbench/src/hooks/use-agent-stream.ts`, `use-session-resync.ts`, `use-session-resync.test.ts` | adapted |
| `packages/client/AGENTS.md`, `README.md` | updated |

## How it satisfies the scope
Spec § B3, B7, P7. Deviations / choices: (1) a snapshot goes only to the subscriber whose request it answers
(for a request caused by its own `onSnapshot`), and to every `onSnapshot` subscriber for a reconnect/reset
resubscription (B7 says "every local onSnapshot" for any answer; delivering a refresh answer to subscribers that
already hold the rows would replace their windows for nothing). (2) A snapshot holds as many rows as the
largest local `limit`. (3) A refused resubscription (agent archived meanwhile) leaves settled subscribers silent.
`agent-wait.ts` follows `agent_update` and needed no change; `science-work-store.ts` and `use-update-impact.ts`
do not read `agent_stream`.

## Build & test results
```
$ npm run build:client                                      -> success
$ npx tsc -p packages/workbench/tsconfig.json --noEmit      -> no errors
$ npx vitest run packages/client packages/workbench/src/hooks
  Test Files 29 passed (29), Tests 474 passed (474)
$ npx oxlint / oxfmt on the changed files                   -> no new warnings (daemon-client.ts has pre-existing no-underscore-dangle warnings); formatted
$ rg -n "agentStreams" packages/client/src packages/workbench/src -> no match
Real dev daemon (throwaway test in packages/cli, removed afterwards): create+idle, subscribe with limit 50 +
onSnapshot -> 1 snapshot (4 items, seqEnd 3); a second turn's rows arrived through the handler
(user_message@4 .. turn_completed@7) and waitForIdle resolved; after close + connect again no onSnapshot
(unchanged) and the next turn's 4 rows arrived.
```

## Acceptance criteria
- [x] Two local subscribers -> one request; an `onSnapshot` subscriber's request is its own, its snapshot precedes later frames (pistudio-client.test.ts)
- [x] After drop + reconnect: `known` sent; `unchanged` -> no onSnapshot; a page -> each one (test)
- [x] After `agent_timeline_reset`: no `known`, snapshot with the new `timelineId`, new seqs not swallowed (test)
- [x] Refusal rejects `ready` with `AgentStreamError`, handler never fires, no unsubscribe sent (test)
- [x] Last `unsubscribe` sends the request, an earlier one does not (test)
- [x] Real dev daemon: rows through `timeline.subscribe`, `waitForIdle` resolves (run above)
- [x] `rg agentStreams packages/client/src packages/workbench/src` empty

## Follow-ups / TODO(verify)
- `packages/cli` still uses the old behaviour (task-006); `desktop/apps/pistudiodesktop/src-tauri/.../transfer_tests.rs:234` still reads `hellos[0]["agentStreams"]` (task-007's desktop part).
- Sprint 167 reworks `use-agent-stream.ts` / `use-session-resync.ts` to use snapshots.
