# Task 003 — Workbench: markup detection and field summary (pure)

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`src/timeline/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
Pure functions decide whether a message's text is prose, a field set or code, and turn a field set into a title,
chips and ordered properties with readable labels — by value shape only (C1, C7, C8).

## Scope references
- `swe/features/custom-message-rows.md` § Markup detection, § Field summary, § Error handling & edge cases, C1, C3, C5, C7, C8
- `packages/workbench/src/timeline/tool-arguments.ts` (`argumentPreview`, `argumentsLayout`; reused, not changed)

## What to build
- `src/timeline/custom-markup.ts`: `MarkupView`, `markupView(text)` per the pseudocode: 64 KiB cap; JSON object
  with ≥1 key → `fields`, `{}`/`[]`/any array → `code`; flat XML → `fields` (null-prototype object, entities,
  repeats → arrays, `<x/>` → `""`); balanced XML → `code` with `root` and `lineCount`; everything else prose.
  Linear scan, no DOM parser.
- `src/timeline/custom-summary.ts`: `classifyValue`, `statusTone`, `humanizeLabel`, `summarizeFields` per the
  spec's tables (classification order; the three C7 word lists; the C8 acronym list).
- Tests: `custom-markup.test.ts`, `custom-summary.test.ts` (every case the spec's § Test plan lists for them).

## Out of scope
Rendering (task-005), stacks (task-004).

## Acceptance criteria
- [ ] Every edge-case row of the spec that concerns detection or summary is a test.
- [ ] No string literal in either module equals a `customType` or field name; the only word lists are C7's and C8's.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline/custom-markup.test.ts packages/workbench/src/timeline/custom-summary.test.ts`; `npm run build:workbench`; scoped fmt and lint.
