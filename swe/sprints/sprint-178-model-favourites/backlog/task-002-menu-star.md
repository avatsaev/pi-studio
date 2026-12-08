# Task 002 — Star toggle and Favourites section in ModelMenu

- **Sprint:** sprints/sprint-178-model-favourites
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
Star models in the menu; favourites listed first.

## Scope references
- `swe/features/model-favourites.md` § Public contract (Menu A), § Behavior
- `packages/workbench/src/features/chat/ModelMenu.tsx` + `.module.css`

## What to build
- Star button at each row's right (does not pick, does not close); `Favourites` section above provider groups in stored order, header even with one provider; search filters it; unavailable favourites not listed.

## Out of scope
- Settings, shortcut.

## Acceptance criteria
- [ ] Starring moves a model into Favourites, kept after reload; the checkmark still marks the current model.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
