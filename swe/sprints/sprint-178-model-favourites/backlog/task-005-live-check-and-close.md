# Task 005 — Live check, docs, spec close

- **Sprint:** sprints/sprint-178-model-favourites
- **Status:** backlog
- **Type:** test
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002, task-003, task-004

## Goal
Prove favourites end to end and record them.

## Scope references
- `swe/features/model-favourites.md` § Acceptance criteria
- `packages/workbench/AGENTS.md`, `swe/MAIN-SCOPE.md`, `swe/sprints/PLAN.md`

## What to build
- Browser and desktop: every acceptance criterion with the mock provider's model list; docs (storage key, shortcut, Settings → Models).

## Out of scope
- None.

## Acceptance criteria
- [ ] Every spec acceptance criterion checked.
- [ ] Docs updated.

## Test / verification plan
- Full gates once.
- Dev daemon on a spare port (`PI_STUDIO_LISTEN=127.0.0.1:<port> npm run dev:daemon`, never the owner's 6767) and the web-client dev server against it; check in a browser; desktop webview where noted.
