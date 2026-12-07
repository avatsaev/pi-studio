# Task 002 — `hasHistory` in the agent list; idle timelines leave memory

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/server, packages/client (types)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, sprint-166/task-003

## Goal
A client knows whether an agent has a conversation without fetching it, and the daemon stops holding the
history of agents nobody watches.

## Context / why
The workbench decides "is this an empty draft" from the timeline it fetched at connect: the title
fallback, the sidebar's "empty" presentation and `discardIfEmpty`, which **deletes** the agent when its tab
is closed. Once history is loaded lazily, an unloaded conversation would look empty. Separately,
`TimelineRegistry` drops a store only on archive and delete. Sprint 150 left idle eviction out because a
rebuild renumbers rows under an open tab; subscriptions and the timeline id remove that objection.

## Scope references
- `swe/features/daemon-performance.md` § C2, C3, P10, P11
- `packages/protocol/src/messages.ts` (`list_agents_response`), fixture
  `packages/protocol/fixtures/external-clients/list_agents_response.json`
- `packages/server/src/daemon/bootstrap.ts` (`list_agents_request` `:501`), `dev-bootstrap.ts`
- `packages/server/src/persistence/entity-schemas.ts` (`lastUserMessageAt` `:87`, declared, never written)
- `packages/server/src/agent/agent-service.ts` (`acceptPrompt`), `agent-manager.ts`,
  `timeline-registry.ts`, `agent-stream-subscriptions.ts` (`count`)
- `packages/client/src/pistudio-client.ts` (the list's type, if typed there)

## What to build
- `acceptPrompt` writes `lastUserMessageAt` on the record with the status change it already saves (one
  write, not two).
- `list_agents_response.agents[].hasHistory`: `lastUserMessageAt` set, or a persistence handle present
  (P11). Schema, both bootstraps, the fixture (additive), the SDK type.
- `TimelineRegistry`: a last-use time per store (seed, page, append, subscribe); `evictIdle(isHeld, now)`
  drops stores unused for `TIMELINE_IDLE_EVICT_MS` (10 minutes) whose agent is not held. Held means: a
  live session, a stream subscriber, a seed in flight, or a claim. A minute timer in both bootstraps,
  unref'd, stopped at shutdown; one debug line per eviction.

## Out of scope
A size cap on a single store. Evicting while a subscriber exists.

## Acceptance criteria
- [ ] A draft that never took a prompt lists `hasHistory: false`; after its first accepted prompt `true`,
      also after a daemon restart; an old record with a persistence handle and no `lastUserMessageAt`
      lists `true`.
- [ ] Given an agent with no session and no subscriber, its store is gone after 10 idle minutes (fake
      clock); a later fetch rebuilds it with a different `timelineId`.
- [ ] Not evicted: a store with a subscriber; one whose agent has a live session; one being seeded; one
      whose agent holds a claim.
- [ ] Given a client that held the old `timelineId`, its next subscribe with `known` answers a page, not
      `unchanged`.

## Test / verification plan
- `npx vitest run packages/protocol packages/server/src/agent packages/server/src/daemon`
- `npm run fixtures:update -w @av-pi-studio/protocol` (an additive fixture edit: no `formatVersion` bump)
- `npm run build:protocol && npm run build:server && npm run build:client`

## Notes
Opening the `/` menu on a draft spawns Pi (`handleListCommands`) and so gives it a persistence handle:
such a draft now counts as having history and is not discarded when its tab closes. That is the cost of
P11's safe side; record it in the summary for the owner.
