# Task 002 — Tool cards fold by position

- **Sprint:** sprints/sprint-168-timeline-row-folding
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (chat timeline)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
A finished tool call stays open while it is the newest item in the timeline and folds once anything appears
below it, unless the reader is scrolled up.

## Context / why
See task-001. The timeline owns the fold state so a virtualised row that unmounts and mounts again comes back
in the state it had.

## Scope references
- `swe/features/timeline-row-folding.md` § Fold rule, § Tool card, § Behavior & algorithms
- `packages/workbench/src/features/chat/Timeline.tsx` (`renderRow`, `renderComposedItem`, the composed list,
  `useBottomAnchor` at `:302`)
- `packages/workbench/src/features/chat/use-bottom-anchor.ts` (`pinned`)
- `packages/workbench/src/features/chat/rows/ToolCard.tsx`

## What to build
- `Timeline.tsx`: keep a fold-state map (state or ref + version) per timeline; after each change of the
  composed items or of `pinned`, compute it with `applyFolds` over the tool and reasoning rows, with
  `isNewest` = the row is the composed list's last item. Pass `defaultExpanded` to `ToolCard`.
- `ToolCard.tsx`: `expanded = userExpanded ?? defaultExpanded`, with `defaultExpanded` a required prop (the
  timeline always passes it).
- The virtualiser re-measures on the height change as today; check the bottom anchor keeps the view pinned
  when the previous card folds as a new row arrives.

## Out of scope
Thinking rows (task-003).

## Acceptance criteria
- [ ] A completed call with nothing after it stays open; a new row while pinned folds it.
- [ ] Failed and canceled calls stay open whatever follows.
- [ ] Scrolled up: nothing folds; on jump-to-latest every fold applies.
- [ ] A card opened or closed by hand keeps that state when rows arrive.
- [ ] After a reload, only the newest row is open, plus failed and canceled calls.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline packages/workbench/src/features/chat`
- `npm run build:workbench`; lint and format on changed files.
- Browser check against the dev daemon (`npm run dev:daemon` on a port other than 6767; `#tool`, `#tool shell`
  prompts, several in a row), pinned and scrolled up.

## Notes
`connector={!isLast}` already uses the same "last composed item" notion; reuse its source instead of a second
computation.
