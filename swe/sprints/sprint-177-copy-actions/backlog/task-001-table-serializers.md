# Task 001 — Pure `tableToMarkdown` / `tableToCsv`

- **Sprint:** sprints/sprint-177-copy-actions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Serialize a rendered Markdown table from its hast node.

## Scope references
- `swe/features/timeline-copy-actions.md` § Public contract (pure helpers), § Error handling (pipes, newlines)
- `packages/workbench/src/timeline/table-copy.ts` + `.test.ts` (new)

## What to build
- Input: the hast `table` element react-markdown passes as `node` (confirm this, then close the spec's TODO).
- Markdown: GFM pipe table, alignment row from `align`, `|` escaped, inline formatting kept as text.
- CSV: RFC 4180 quoting, formatting stripped.

## Out of scope
- Buttons.

## Acceptance criteria
- [ ] Unit tests: alignment, escaped pipe, newline in a cell, empty cells, header-only table.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
