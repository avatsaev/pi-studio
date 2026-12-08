# Task 003 — ArrowUp/ArrowDown recall in the composer

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, sprint-175/task-003

## Goal
Walk earlier prompts with the arrow keys without losing the draft.

## Scope references
- `swe/features/composer-prompt-history.md` § Behavior (ArrowUp/Down, Esc while browsing)
- `packages/workbench/src/features/chat/Composer.tsx` `handleKeyDown`

## What to build
- Browsing state per composer: stashed working text + index.
- ArrowUp/Down per the helpers; any edit leaves browsing keeping the text; Esc while browsing restores the working text before the double-Esc rule; send leaves browsing.
- Slash-menu and compacting branches keep precedence.

## Out of scope
- History beyond loaded rows.

## Acceptance criteria
- [ ] Three prompts recalled newest first from an empty composer; ArrowDown back to the original draft.
- [ ] Editing a recalled prompt keeps it as the draft.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.

## Notes
Depends on sprint-175/task-003 because both edit `handleKeyDown`.
