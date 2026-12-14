# Task 003 — Wire helpers, shared move reconciliation, batch runner

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / files
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
One runner executes a planned move, copy or delete batch one item at a time with progress, keeps
going past failures, reconciles tabs and listings, and reports once.

## Scope references
- `swe/features/file-explorer-multi-select.md` § Running a batch, § Delete (cleanup), § Error handling
- `packages/workbench/src/features/files/move-entry.ts`, `delete-entry.ts` (error-code maps),
  `FileExplorer.tsx` (`applyMove` closure: invalidate parents, `repathAfterMove`, `withClosedDiffs`,
  `closeByPathPrefix`, reopen tabs), `FileContextMenu.tsx` `remove()` (delete reconciliation),
  `move-status.ts`
- `packages/workbench/src/stores/explorer-store.ts`, `stores/tab-store.ts`

## What to build
- `copy-entry.ts`: `copyEntry(client, path, destinationDir) → destination` with an error-code map.
- `moveEntry(..., {overwrite})`.
- Extract `applyMove`'s reconciliation into a module function used by both the single move and the
  batch (no behaviour change for single moves).
- `batch-ops.ts`: `runBatch(kind, plan, deps)` — sequential RPCs, progress callback ("Moving 3 of
  12…"), failure collection, one invalidation per touched parent at the end, a module-level guard
  refusing a second batch while one runs, result = new paths + failures. Delete reconciliation:
  close tabs under each path; drop deleted paths from selection, `expanded` and the clipboard; reset
  focus to the common parent (fixes the stale New File target).
- Dependencies injected (client, stores, confirm/alert) so the runner is unit-testable.

## Out of scope
UI, dialogs, keyboard (tasks 004–005).

## Acceptance criteria
- [ ] Tests with a fake client: a failing middle item does not stop the rest; failures are returned;
      a second concurrent batch is refused; delete cleanup leaves no deleted path in selection,
      `expanded`, clipboard.
- [ ] Single-item move behaves exactly as before (existing tests pass).

## Test / verification plan
- `npx vitest run packages/workbench/src/features/files`; `npm run build:workbench`; lint/fmt.
