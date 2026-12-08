# Task 003 — Settings → Models: reorder and remove

- **Sprint:** sprints/sprint-178-model-favourites
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
One list to order and prune favourites.

## Scope references
- `swe/features/model-favourites.md` § Public contract (Settings C), § Error handling (unavailable)
- `packages/workbench/src/features/settings/settings-categories.ts` (+ test), `packages/workbench/src/features/settings/ModelsPanel.tsx` + `.module.css` (new)
- Drag pattern: `packages/workbench/src/features/sessions/SessionList.tsx`

## What to build
- Category `models` (`Models`), always available.
- Rows: drag handle (native HTML drag), Up/Down buttons, ×; `+ Add a model` opens the model picker; unavailable rows dimmed with `Not available on this daemon`.

## Out of scope
- Menu, shortcut.

## Acceptance criteria
- [ ] Drag and Up/Down change the stored order; × removes; Add adds at the end.
- [ ] `settings-categories.test.ts` updated.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
