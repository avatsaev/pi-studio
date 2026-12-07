# Task 004 — Workbench: nothing is fetched at connect; a tab loads its newest page

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (hooks, chat)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-003

## Goal
Connecting costs one agent list. A chat tab gets its history when it is shown, and a reconnect or a fork
brings it up to date without refetching whole conversations.

## Context / why
`restoreAgents` pages every agent's timeline to completion at connect, tab or no tab.
`use-session-resync.ts` does it again for every session on every reconnect, and
`use-timeline-reset-watch.ts` after every fork. The SDK's subscription (sprint 166) answers with the newest
page, says "unchanged" when nothing happened, and subscribes again by itself after a reconnect or a reset.

## Scope references
- `swe/features/daemon-performance.md` § C4, C5, C7, P12, § TODO(verify) last item
- `packages/workbench/src/hooks/use-session-restore.ts` (`restoreAgents` `:164-211`, `RestoredAgent`),
  `use-agent-stream.ts`, `agent-stream-events.ts`, `use-session-resync.ts` (`resyncTimeline`),
  `use-timeline-reset-watch.ts` (`handleAgentTimelineReset`)
- `packages/workbench/src/features/chat/ChatPanel.tsx`, `Timeline.tsx` (the empty state `:297-304`)
- `packages/workbench/AGENTS.md`

## What to build
- Restore: `list_agents_request` only. Each agent is hydrated unloaded, with `hasHistory` from the list
  and the title rule `title || (hasHistory ? cwd's last segment : "New chat") || "Restored"`. No timeline
  request.
- `useAgentStream`: `timeline.subscribe(handler, { limit: 100, known, onSnapshot })`, with `known` from
  the session's window. A snapshot goes to the store's snapshot action, live events to `applyLive`.
- `Timeline`: a session with `hasHistory` and no loaded window shows a loading state, not "No messages
  yet".
- `use-session-resync.ts` keeps `resyncStatuses`; `resyncTimeline` and its collector go.
  `use-timeline-reset-watch.ts`'s refetch goes (the SDK subscribes again); if nothing else is left in the
  hook, the hook goes.
- Establish what a session with no mounted tab does with live events today and what brings it up to date
  when its tab opens; record it. After this task the answer is `known` at mount.

## Out of scope
Loading older pages (task-005). Changing which tabs are kept mounted.

## Acceptance criteria
- [ ] Against the scripted daemon with five agents: connecting sends one `list_agents_request`, no
      `fetch_agent_timeline_request` and no subscribe; opening one chat tab sends one subscribe with
      `limit: 100`.
- [ ] A restored conversation that was never opened keeps its title, is not shown as empty, and survives
      closing its tab.
- [ ] After a reconnect with nothing new, the open tab's rows are the same objects (no re-render of the
      list); with a new turn recorded meanwhile, the window shows it.
- [ ] After a fork from another window, the open tab shows the forked conversation.
- [ ] A tab closed and opened again on an unchanged agent sends `known` and gets `unchanged`.
- [ ] A prompt sent while the first snapshot is pending appears once.

## Test / verification plan
- Pure tests of the restore and of the subscribe wiring against the scripted daemon (the hooks' exported
  functions, as today: no DOM in this project's Vitest).
- `npx vitest run packages/workbench/src/hooks packages/workbench/src/stores`
- `npm run typecheck`; the browser is checked in task-006.

## Notes
`claimedChatIdentities` and the pane restore key off sessions, not timelines: they need no change, but
their tests hydrate sessions with timelines and may need the new shape.
