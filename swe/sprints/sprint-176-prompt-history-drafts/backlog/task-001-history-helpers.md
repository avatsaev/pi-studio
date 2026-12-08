# Task 001 — Pure prompt-history helpers

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
Pure functions that build and walk prompt history from loaded user rows.

## Scope references
- `swe/features/composer-prompt-history.md` § Public contract (pure helpers), § Error handling
- `packages/workbench/src/features/chat/prompt-history.ts` + `.test.ts` (new)

## What to build
- `historyEntries(rows)` newest first, consecutive duplicates collapsed, images ignored.
- `nextHistoryIndex(index, direction, length)`.
- `shouldEnterHistory(text, selStart, selEnd, key)`: ArrowUp only when caret at 0 or text empty; ArrowDown only at the end.

## Out of scope
- Composer wiring (task-003).

## Acceptance criteria
- [ ] Unit tests for each helper including multi-line caret cases and empty history.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
