# Task 005 — SDK: `timeline.subscribe` subscribes on the daemon

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/client, packages/workbench (call sites only)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003

## Goal
A caller of `client.agent(id).timeline.subscribe` receives the agent's stream again, through one daemon
subscription per agent that survives reconnects and resets.

## Context / why
`TimelineHandle.subscribe` only filters broadcast frames locally (`pistudio-client.ts:1345`). After
task-003 no frame arrives unless the connection subscribed. The SDK reconnects in place (the same client
object, a new daemon session), so it must subscribe again itself.

## Scope references
- `swe/features/daemon-performance.md` § B3, B7, P7
- `packages/client/src/pistudio-client.ts` (`PiStudioAgentTimelineHandle`, `TimelineHandle`,
  `PiStudioAgentStreamHandler`), `daemon-client.ts` (`DaemonClientOptions.agentStreams` `:60`, the `hello`
  it builds `:179`, `onStateChange`), `agent-wait.ts`
- `packages/client/src/test-support/scripted-daemon.ts`
- Callers: `packages/workbench/src/hooks/use-agent-stream.ts`, `use-session-resync.ts`
- `packages/client/AGENTS.md`, `packages/client/README.md`

## What to build
- `timeline.subscribe(handler, opts?)` with the signature and behaviour of § B3 and § B7: the returned
  `AgentStreamSubscription` (`ready`, `unsubscribe`); one daemon subscription per agent shared by local
  subscribers; `limit`, `known`, `onSnapshot`; the remembered `{ timelineId, seqEnd }`; subscribing again
  when the connection opens again and on `agent_timeline_reset`; dropping a frame whose `seq` is not above
  the remembered one; unsubscribing on the daemon with the last local subscriber.
- `AgentStreamError` (`not_found`, `too_many_subscriptions`) for a refusal, like `AgentTodosError`.
- `timeline.fetch` returns `timelineId` and `hasOlder` (types only; the daemon already answers them).
- Remove `DaemonClientOptions.agentStreams` and the `hello` member.
- The scripted daemon answers the two new requests.
- Workbench call sites adapt to the new return type with no change of behaviour (`unsubscribe` in the
  effect cleanup; live-only subscriptions).

## Out of scope
Using snapshots in the workbench (sprint 167). The CLI (task-006).

## Acceptance criteria
- [ ] Two local subscribers of one agent cause one `agent_stream_subscribe_request`; the request of a
      subscriber with `onSnapshot` is sent for it and its snapshot is delivered before any later frame.
- [ ] After the connection drops and opens again, the SDK subscribes again with `known`; an `unchanged`
      answer calls no `onSnapshot`; a page answer calls each one.
- [ ] After `agent_timeline_reset`, the SDK subscribes again without `known` and the snapshot carries the
      new `timelineId`.
- [ ] A refusal rejects `ready` with `AgentStreamError`; the handler never fires.
- [ ] The last `unsubscribe` sends `agent_stream_unsubscribe_request`; an earlier one does not.
- [ ] Against a real dev daemon: a turn's rows arrive through `timeline.subscribe`, and `waitForIdle`
      still resolves.
- [ ] `rg -n "agentStreams" packages/client/src packages/workbench/src` finds nothing.

## Test / verification plan
- Unit tests against the scripted daemon; the existing SDK e2e tests against a dev daemon.
- `npx vitest run packages/client packages/workbench/src/hooks`
- `npm run build:client`; `npm run typecheck` for the workbench call sites

## Notes
`agent-wait.ts` follows `agent_update`, which is still sent to every session: it needs no subscription.
`packages/workbench/src/features/onboarding/science-work-store.ts` and `use-update-impact.ts` use
`onSessionMessage` directly: confirm neither reads `agent_stream`.
