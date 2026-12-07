# Task 002 — The timeline store has an id and reports `hasOlder`

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (timeline store)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
A client can tell whether the sequence numbers it holds still mean anything, and whether a page has rows
before it.

## Context / why
Sequence numbers restart whenever a store is rebuilt (daemon restart, fork, and from sprint 167 idle
eviction). Today a client cannot notice, so it refetches everything on every reconnect. P6: the store
carries an id that changes with the numbering.

## Scope references
- `swe/features/daemon-performance.md` § B4, P6
- `packages/server/src/agent/timeline-store.ts` (`AgentTimelineStore`, `page`, `replaceRows`, `TimelinePage`)
- `packages/server/src/agent/timeline-registry.ts`
- `packages/server/src/agent/timeline-rpc.ts`
- `swe/features/timeline-streaming.md` § Timeline model

## What to build
- `AgentTimelineStore.id: string`: random at construction; replaced by `replaceRows`. Injectable id
  source for tests.
- `AgentTimelineStore.lastSeq(): number | null` (the last row's `seqEnd`; `null` when empty).
- `TimelinePage.hasOlder: boolean`: true when the store holds a row before the page's first one; `false`
  for an empty page.
- `fetch_agent_timeline_request` answers `timelineId` and `hasOlder`; the "no timeline at all" answer
  carries `timelineId: ""` and `hasOlder: false`.

## Out of scope
Subscriptions (task-003). Making `page()` cheaper: measured at 186 ms for 50 000 rows in 250 pages, not
worth a change.

## Acceptance criteria
- [ ] Two stores have different ids; `replaceRows` changes the id; `append` does not.
- [ ] A tail page (`direction: "before"`, no cursor, `limit: 2`) of a 5-item store has `hasOlder: true`;
      the page that reaches the first row has `hasOlder: false`.
- [ ] The fetch answer carries the store's id and the page's `hasOlder`.

## Test / verification plan
- `npx vitest run packages/server/src/agent/timeline-store.test.ts packages/server/src/agent/timeline-rpc.test.ts`
  (or the files that hold those tests today)
- `npm run build:server` once task-001 and task-003 are in the tree

## Notes
The header comment of `timeline-store.ts` still says rows persist with the agent record; they do not
(daemon audit A5). Correct it while here.
