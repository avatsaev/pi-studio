# Task 003 — Workbench: a session's timeline is a window, in pure TypeScript

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (timeline, session store)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-166/task-005

## Goal
The session store can hold the newest part of a conversation, replace it from a snapshot, grow it upwards
page by page, and keep applying live events, with the same rows a full replay would give.

## Context / why
A session's timeline is today the whole conversation, replayed from every page at connect. O4: a tab loads
the newest page and older ones on scroll. The reducer applies events forwards only, and a tool call's
start and result can fall on two sides of a page boundary: reducing the pages separately would show two
cards.

## Scope references
- `swe/features/daemon-performance.md` § C2, C5, C6, P12, § Error handling (the optimistic-row line),
  § TODO(verify) (features that read the whole local timeline)
- `packages/workbench/src/timeline/reducer.ts` (`applyStreamEvent`, `replayEvents`,
  `addOptimisticUserMessage`, `EMPTY_TIMELINE`)
- `packages/workbench/src/lib/protocol/events.ts` (`flattenTimelineItems`), `timeline-paging.ts`
- `packages/workbench/src/stores/session-store.ts` (`SessionEntry`, `hydrate`, `setTimelineByAgentId`,
  `userMessageCount`), `stores/materialize.ts` (`discardIfEmpty` `:147`)
- `packages/workbench/src/features/sessions/session-presentation.ts` (`:36`, `:45`),
  `features/chat/use-fork-action.ts` (`:52`, `:72`), `features/chat/Composer.tsx` (`:146-156`),
  `hooks/use-thinking-levels.ts`, the compaction-pending readers (`use-is-compacting.ts`,
  `compaction-store.ts`, `ContextMeterPopover.tsx`)

## What to build
- A pure module (for example `timeline/window.ts`) with the window's state — rows, `timelineId`,
  `seqStart`, `seqEnd`, `hasOlder`, `loaded` — and three operations: `fromSnapshot(snapshot, pending
  optimistic rows)`, `prependPage(window, page)`, `applyLive(window, event, meta)`. `prependPage` returns
  the window unchanged and a "stale" result when the page's `timelineId` differs.
- The invariant, tested as a property over generated event sequences cut at every position:
  `prependPage(fromSnapshot(tail), older)` has the same rows as a replay of the whole range. How the
  module gets there (keeping the window's source events and replaying, or a reducer that can extend
  backwards) is the implementer's choice; state the memory cost in the summary.
- `SessionEntry` gains the window fields and `hasHistory`; `hydrate` accepts an unloaded session. Store
  actions: apply a snapshot, prepend a page, mark `hasHistory` when a prompt is accepted.
- Every reader of "is this session empty" moves from `timeline.rows.length` / `userMessageCount` to
  `hasHistory` (the title fallback, `session-presentation.ts`, `discardIfEmpty`, the composer's test and
  `use-thinking-levels.ts`).
- List every feature that reads the whole local timeline and say, per feature, why a window is enough or
  what it needs (the fork action picks from local user rows: decide and record whether it must load more).

## Out of scope
Any network call or React component (task-004, task-005).

## Acceptance criteria
- [ ] The property above holds, including a tool call split across the boundary (one card) and an
      assistant message whose row was sealed in the older page.
- [ ] `fromSnapshot` keeps a pending optimistic user row only when the snapshot does not hold that message.
- [ ] `applyLive` drops an event whose `seq` is not above the window's `seqEnd` and advances `seqEnd`
      otherwise; an event without `seq` (partial tool output, queue state) is applied and leaves it.
- [ ] `discardIfEmpty` refuses a session with `hasHistory: true` whose window is not loaded.
- [ ] The summary lists the whole-timeline readers and the decision for each.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline packages/workbench/src/stores packages/workbench/src/features/sessions`
- `npm run typecheck`

## Notes
`userMessageCount` may stay for what counts messages in the loaded window, but nothing may read it as
"has this agent ever run".
