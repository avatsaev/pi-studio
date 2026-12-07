# Task 003 — The daemon sends an agent's stream to its subscribers only

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent service, ws sessions, both bootstraps)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
`agent_stream` frames of an agent reach the sessions subscribed to it and nobody else, and subscribing
returns the newest page with no gap before the live frames.

## Context / why
`appendStreamEvent` broadcasts every event of every agent to every session not in `agentStreams: "none"`;
clients discard what they do not show. It also builds two arrays per event (`getActiveSessions()`,
`agentStreamRecipients`). With subscriptions an event nobody watches is recorded and never serialised.

## Scope references
- `swe/features/daemon-performance.md` § B1, B2, § Behavior Part B (the first block, B5), § Error handling
- `packages/server/src/agent/agent-service.ts` (`appendStreamEvent`, `beginTurn`, `executeTurn`,
  `cancelTurn`, `recordTurnFailure`, `ensureTimelineSeeded`)
- `packages/server/src/agent/session-operations.ts` (`:136-147`, the steer row sent by hand),
  `slash-command-operations.ts` (compaction's subscription window)
- `packages/server/src/ws/session.ts` (`AgentStreamMode`, `agentStreamRecipients`, `Session.agentStreams`),
  `ws/ws-server.ts` `:212`, `daemon/relay-sessions.ts` `:125`,
  `observability/daemon-status-service.ts` `:80`
- `packages/server/src/ws/session-subscriptions.ts` (`SessionSubscriptions`, `keysOf`)
- `packages/server/src/daemon/bootstrap.ts`, `daemon/dev-bootstrap.ts`,
  `packages/server/src/agent/agent-manager.ts` (`archiveAgent`, `deleteAgent`)

## What to build
- `agent/agent-stream-subscriptions.ts`: subscribers per agent id; `subscribe(session, agentId)` registers
  under `SessionSubscriptions` key `agent_stream:<agentId>` (replace on repeat), `unsubscribe`,
  `of(agentId)`, `count(agentId)`, `dropAgent(agentId)`; a cap of 64 per session.
- Handlers `agent_stream_subscribe_request` and `agent_stream_unsubscribe_request` in **both** bootstraps,
  as specified in § Behavior Part B: refusals as domain answers; the store seeded from the provider's
  history, or created empty for a live agent that has none; the answer (page or `unchanged`) computed and
  the session registered without yielding to I/O in between.
- `appendStreamEvent` takes the subscriber registry instead of a broadcast function and a session list:
  it appends as today, serialises once and sends to `of(agentId)`, and does nothing more when there is no
  subscriber. Every sender of an `agent_stream` frame goes through it, the steer row included.
- Remove `AgentStreamMode`, `agentStreamRecipients`, `Session.agentStreams`, their `hello` plumbing on the
  direct and relay paths, and the `agentStreams` member of the status entry.
- Archive and delete drop the agent's subscriber set.

## Out of scope
Batching (task-004). The SDK and the CLI (task-005, task-006). Fixtures (task-007). Idle eviction and the
asynchronous seed (sprint 167).

## Acceptance criteria
- [ ] Given sessions A (subscribed to X) and B (not), a mock turn on X sends `agent_stream` to A only and
      `agent_update` to both.
- [ ] Given a subscribe with `limit: 50` while the mock streams, the answer's items plus the frames
      received after it hold every recorded row exactly once, in order.
- [ ] Given `known` equal to the store's id and last sequence number, the answer is `unchanged` with no
      `items`; with another id or number it is a page.
- [ ] Given a subscribe for an unknown or archived agent, the answer is `{ ok: false, error: "not_found" }`
      and nothing is registered; the 65th subscription of a session is `too_many_subscriptions`.
- [ ] Given a closed session, its subscriptions are gone and a later event sends nothing to it.
- [ ] Given no subscriber, an event is appended and `JSON.stringify` is not called for it.
- [ ] A steer message's `user_message` row reaches subscribers through the same path.
- [ ] `rg -n "agentStreams|agentStreamRecipients" packages/server/src` finds nothing.

## Test / verification plan
- Unit tests for the registry; daemon-level tests with two test clients over a dev daemon
  (`packages/server/src/daemon/`), direct, and one over a relay session.
- `npx vitest run packages/server/src/agent packages/server/src/ws packages/server/src/daemon packages/server/src/observability`
- `npm run build:protocol && npm run build:server`

## Notes
`packages/server/src/test-support/daemon-test-client.ts` and every server test that waits for
`agent_stream` must subscribe first; expect to touch many test files. Tests in `packages/client` and
`packages/cli` that drive a real daemon through the SDK stay red until task-005 and task-006: say so in
the summary, do not patch them here.
