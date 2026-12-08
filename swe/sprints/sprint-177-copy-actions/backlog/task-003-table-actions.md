# Task 003 — Copy as Markdown / CSV on tables

- **Sprint:** sprints/sprint-177-copy-actions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002

## Goal
Tables offer two copy actions.

## Scope references
- `swe/features/timeline-copy-actions.md` § Public contract (GFM table)
- `packages/workbench/src/timeline/markdown.tsx` (`table` component)

## What to build
- A small header over each table with **Copy as Markdown** and **Copy as CSV** (`CopyButton`), inside lists and blockquotes too.

## Out of scope
- None.

## Acceptance criteria
- [ ] Both actions produce the serializers' output; tables inside a list work.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
