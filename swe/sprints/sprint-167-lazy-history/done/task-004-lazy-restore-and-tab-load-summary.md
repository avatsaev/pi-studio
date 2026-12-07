# Task 004 — Workbench: nothing is fetched at connect; a tab loads its newest page — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- `use-session-restore.ts`: `list_agents_request` only. Each agent is hydrated with `EMPTY_WINDOW` and `hasHistory` from the list; title
  `title || (hasHistory ? cwd's last segment : "New chat") || "Restored"`. No timeline request, no subscribe.
- `use-agent-stream.ts`: `attachSessionStream(client, queryClient, sessionId, agentId)` (exported, the hook calls it) subscribes with
  `{ limit: TIMELINE_PAGE_LIMIT (100), known, onSnapshot }`; `known` is `{ timelineId, seqEnd }` of the session's window when it has a
  timeline id. Snapshot → `applySnapshot`; frames → `applyAgentStreamEvent` → `applyLive` (with `seq`).
- `Timeline.tsx` + new pure `timeline-empty.ts`: `hasHistory` and no loaded window shows "Loading conversation…", never "No messages yet".
- `use-session-resync.ts` keeps `resyncStatuses` only; `resyncTimeline` and its collector deleted.
- `use-timeline-reset-watch.ts` (+ test) deleted with its `WorkbenchBoot` call (nothing was left in it: the SDK subscribes again after
  `agent_timeline_reset`). `lib/protocol/timeline-paging.ts` (+ test, `fetchTimelineEvents`) deleted: no caller was left. The store's
  `setTimeline`/`setTimelineByAgentId` (bridge from task 003) deleted.
- Scripted daemon (`packages/client/src/test-support/scripted-daemon.ts`): snapshot `items` are now projected `other` items (what the workbench
  replays; before they were bare events the workbench could not read) and `list_agents_response` carries `hasHistory` (true once a prompt was
  accepted). Existing client tests assert only item counts and pass. `packages/client/AGENTS.md` line updated.

## What a session with no mounted tab did, and does now (recorded as the task asks)
`TabPanelHost` keeps EVERY open tab mounted (hidden, never unmounted), so every open chat tab has its subscription. A session with no open
tab (restored and never opened, or its tab closed) had no handler: before sprint 166 the daemon still sent it every agent's frames and the
client dropped them; since 166 the daemon sends it nothing. Its window went stale and nothing refreshed it until the next full resync at a
reconnect (a reopened tab showed stale history until then). Now: its window is kept as it is; when its tab opens, `attachSessionStream`
sends `known` and the daemon answers `unchanged` (same rows, same objects) or the newest page (replaces the window). Documented in
`packages/workbench/AGENTS.md` ("Connecting costs one agent list…").

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/hooks/use-session-restore.ts` | restore from the list only |
| `packages/workbench/src/hooks/use-agent-stream.ts` | `attachSessionStream`, `known`, `onSnapshot` |
| `packages/workbench/src/hooks/use-agent-stream.test.ts` | created: against the SDK's scripted daemon (5 agents; restore; open tab; reopen with known; moved on meanwhile; reconnect same/new; fork; prompt during pending snapshot ×2) |
| `packages/workbench/src/hooks/use-session-resync.ts` (+ test rewritten) | statuses only |
| `packages/workbench/src/hooks/use-timeline-reset-watch.ts` (+ test), `lib/protocol/timeline-paging.ts` (+ test) | deleted |
| `packages/workbench/src/features/chat/{Timeline.tsx,timeline-empty.ts,timeline-empty.test.ts}` | loading state |
| `packages/workbench/src/stores/session-store.ts` (+ test) | `setTimeline*` removed |
| `packages/workbench/src/shell/WorkbenchBoot.tsx` | reset-watch removed |
| `packages/client/src/test-support/scripted-daemon.ts`, `packages/client/AGENTS.md` | projected items, `hasHistory` |
| `packages/workbench/AGENTS.md` | layout, new invariant replacing "Restored history is paged to completion", fork section |

## Build & test results
```
$ npx tsc -p packages/workbench --noEmit                         -> no errors
$ npx vitest run packages/workbench packages/client
  Test Files  191 passed (191)   Tests  2762 passed (2762)
$ npx vitest run packages/workbench/src/hooks packages/workbench/src/stores -> 31 files, 355 passed
$ npx oxfmt --check packages/workbench/src packages/client/src/test-support -> clean
$ npx oxlint <changed dirs>  -> only pre-existing warnings
Mutation checks: sending no `known` fails "closed and opened again"; keeping every pending row fails "page already holds it".
```

## Acceptance criteria
- [x] Five agents: connect sends one `list_agents_request`, no fetch, no subscribe; one tab sends one subscribe with `limit: 100` (use-agent-stream.test.ts)
- [x] A restored never-opened conversation keeps its title, is not empty, survives closing its tab (use-agent-stream.test.ts, materialize.test.ts)
- [x] After a reconnect with nothing new the window object is the same; with a new turn recorded meanwhile it shows it
- [x] After a fork the open tab shows the forked conversation (new `timelineId`, no `known` on the second request)
- [x] A tab closed and opened again on an unchanged agent sends `known` and keeps its window
- [x] A prompt sent while the first snapshot is pending appears once (page lacks it → frame confirms; page holds it → replaces)

## Follow-ups / TODO(verify)
- The sidebar's failure reason (`session-presentation.ts`) now reads from a window that is empty until the tab loads: a failed session never opened shows "turn failed" without the reason line. Check in task 006's live run.
- The browser is checked in task 006 (this task has no live run).
