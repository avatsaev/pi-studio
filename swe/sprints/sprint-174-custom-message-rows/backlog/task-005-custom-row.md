# Task 005 — Workbench: the custom message row (line, card, code, Details)

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`timeline/`, `features/chat/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-003, task-004

## Goal
One custom message reads as a quiet line; markup becomes a titled card with chips, path links and ids that folds
by position; `details` is one click away (C3, C5, C6, C9).

## Scope references
- `swe/features/custom-message-rows.md` § One custom message, § Fold rule, § Error handling & edge cases, C3, C5, C6, C9
- `swe/notes/custom-message-rows-mockup.html` (layout sketch; the spec wins)
- `features/chat/rows/ToolCard.tsx` (header pattern, `openFileTab` + `resolveFileOpenTarget`), `ReasoningRow`,
  `ToolArguments.tsx` (`ToolArguments`, `CopyArgumentsButton`), `timeline/highlight.ts` (`highlightToHtml`),
  `@av-pi-studio/ui-library` `StatusBadge`

## What to build
- `row-model.ts` `CustomRow`: `details?`, `detailsCut?`; `reducer.ts` `onCustomMessage` copies them (`reducer.test.ts`).
- `CustomMessageRow.tsx` rewritten: the line (no meta line; humanised label with the raw `customType` as
  tooltip; time at the right), the five views of the spec's table, the card, the footer (Details, Raw text,
  Copy via the host clipboard), images; foldable views take `open`/`onToggle` from the timeline's fold map.
  Code view through `highlightToHtml`, never a markdown fence.
- `Timeline.tsx` `foldInputs`: `{ id, kind: "custom", isNewest }` for `fields`/`code` rows (memoised `markupView`).
- CSS in `rows.module.css` with tokens only (sizes per C6); no new tokens, no `RowShell` variant.

## Out of scope
Stacks (task-006).

## Acceptance criteria
- [ ] Against the dev daemon: `#ext details` shows the card while newest and folds to its line once a row follows
      (pinned), not while scrolled up; the path opens a file tab; Details and Raw text open and copy.
- [ ] `#ext markup` gives one card, three code blocks and one prose row that never folds; backticks in a code
      view do not end it.
- [ ] Every line and footer toggle: `role="button"`, `aria-expanded`, Enter and Space.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline/reducer.test.ts`; `npm run build:workbench`; scoped fmt and
  lint. Browser look in light and dark is the orchestrator's (task-007); report anything unchecked.
