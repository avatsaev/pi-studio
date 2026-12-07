# Task 002 — The timeline store has an id and reports `hasOlder` — Summary

- **Sprint:** sprints/sprint-166-agent-stream-subscriptions
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
`AgentTimelineStore.id` (random, injectable `newId`, replaced by `replaceRows`), `lastSeq()`, `TimelinePage.hasOlder`;
`fetch_agent_timeline_request` answers `timelineId` (`""` with no timeline) and `hasOlder`. Header comment of
`timeline-store.ts` corrected (rows are in memory only).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/timeline-store.ts` | id, lastSeq, hasOlder, header comment |
| `packages/server/src/agent/timeline-rpc.ts` | `timelineId`, `hasOlder` in both answers |
| `packages/server/src/agent/timeline-store.test.ts`, `timeline-rpc.test.ts`, `timeline-store-equivalence.test.ts` | tests; reference store gained `hasOlder` |
| `packages/server/AGENTS.md` | timeline-store / timeline-rpc entries |

## Build & test results
```
$ npx vitest run packages/server/src/agent/timeline -> 5 files, 43 passed
$ npx oxlint / oxfmt on those files -> clean
```
(`npm run build:server` is run after task 003, as the task says.)

## Acceptance criteria
- [x] Two stores differ in id; `replaceRows` changes it; `append` does not (timeline-store.test.ts)
- [x] Tail page of a 5-item store, limit 2: `hasOlder: true`; the page reaching the first row: false
- [x] Fetch answer carries the store's id and `hasOlder` (timeline-rpc.test.ts)

## Follow-ups / TODO(verify)
- none
