# Task 002 — Pure selection model and batch planner

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / files
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Selection (click, Ctrl/Cmd+click, Shift+click, select all, prune, topmost) and batch planning (no-ops,
illegal items, conflicts, multi-source drop legality) are pure, unit-tested functions.

## Scope references
- `swe/features/file-explorer-multi-select.md` § Selection model, § Running a batch (plan half),
  § Drag and drop (legality), § Error handling & edge cases
- `packages/workbench/src/features/files/file-tree.ts` (`flattenTree`, `rowKey`, row kinds),
  `move-target.ts` (`resolveMoveTarget`, to generalise), `move-target.test.ts`

## What to build
- `features/files/explorer-selection.ts`: `selectable(row)`, `click(state, row, {toggle, shift}, rows)`,
  `selectAll(rows)`, `prune(state, rows)`, `topmost(paths)`. State `{selection: Set<string>, anchor,
  focus}`; the root row is never selectable; `loading`/`error`/`draft`/`rename` rows are skipped.
- `features/files/batch-plan.ts`: `planMove(sources, targetDir, listingNames)` → items with
  `noop | illegal | conflict | ok`; `planCopy(sources, targetDir)` (only `into_descendant` illegal);
  `dropTarget(sources, row, rootPath)` → target dir or null (refused if any source is the target or
  its ancestor, or outside root; allowed if one source would move).

## Out of scope
Store, components, RPC calls.

## Acceptance criteria
- [ ] Every row of the spec's edge-case table that is decidable without IO has a test.
- [ ] Shift+click range uses visible row order; Ctrl/Cmd+click toggles and moves the anchor.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/files/explorer-selection.test.ts packages/workbench/src/features/files/batch-plan.test.ts packages/workbench/src/features/files/move-target.test.ts`;
  `npm run build:workbench`; lint/fmt on changed files.
