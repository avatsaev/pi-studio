# Task 001 — summary

**Built:** `packages/workbench/src/timeline/row-folding.ts`: `FoldInput`, `defaultOpen(row)` (tool: running, error, canceled or newest; thinking: streaming or newest) and `applyFolds(prev, rows, pinned)` (pinned: every value is `defaultOpen`; not pinned: a row whose default opens it opens, a row with no earlier value takes its default, others keep their value; rows that are gone are dropped; returns `prev` itself when nothing changed). `applyFolds` takes and returns `ReadonlyMap` (returning the same instance forbids a mutable `Map` return type).

**Files:** `timeline/row-folding.ts`, `timeline/row-folding.test.ts` (open-by-default table newest and not, pinned recompute, unpinned keep/open/new row, re-pin, same-instance, dropped rows).

**Commands:** `npx vitest run packages/workbench` → 186 files, 2503 tests passed; `npm run build:workbench` ok; `npx oxlint`/`npx oxfmt --check` on the files clean.

**Acceptance:** all four criteria covered by the tests.

**TODO(verify):** none.
