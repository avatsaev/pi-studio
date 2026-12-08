# Task 001 — The fold rule, in pure TypeScript

- **Sprint:** sprints/sprint-168-timeline-row-folding
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (timeline)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
One pure module decides whether a tool or thinking row is open by default, and how that decision is
applied while the reader is scrolled away from the bottom.

## Context / why
Today `ToolCard` folds a call the moment it completes, and thinking rows never fold. The owner chose rule A:
a row stays open while it is the newest item and folds once anything appears below it, but never under the
reader's eyes. Keeping the decision pure makes it testable without a DOM (the repo's rule for UI logic).

## Scope references
- `swe/features/timeline-row-folding.md` § Fold rule, § Behavior & algorithms, § Error handling
- `packages/workbench/src/features/chat/rows/ToolCard.tsx` (`expanded = userExpanded ?? row.status !== "completed"`)
- `packages/workbench/src/timeline/row-model.ts` (`ToolRow.status`, `ReasoningRow.streaming`)

## What to build
- Create `packages/workbench/src/timeline/row-folding.ts`:
  - `defaultOpen(row: FoldInput): boolean` per the spec's table (tool: running, error, canceled or newest;
    reasoning: streaming or newest).
  - `applyFolds(prev: ReadonlyMap<string, boolean>, rows: readonly FoldInput & {id}[], pinned: boolean): Map<string, boolean>`:
    when `pinned`, every value is `defaultOpen`; when not, a row whose default would open it opens, every
    other row keeps its previous value (a row with no previous value takes its default). Returns the same
    map instance when nothing changed, so React can skip a render.
- Tests in `row-folding.test.ts`.

## Out of scope
Wiring into `Timeline.tsx` and the rows (task-002, task-003).

## Acceptance criteria
- [ ] Every row of the spec's open-by-default table holds, newest and not newest.
- [ ] Unpinned: a completed call that stops being newest keeps `true`; a new running call is `true`.
- [ ] Re-pinned: every value is recomputed from `defaultOpen`.
- [ ] No change → the same map instance.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline/row-folding.test.ts`
- `npm run build:workbench` (or the package's typecheck) succeeds; `npx oxlint`/`npx oxfmt --check` on the files.

## Notes
`FoldInput.isNewest` is computed by the caller over the composed items (rows plus dialog cards), not over
rows alone.
