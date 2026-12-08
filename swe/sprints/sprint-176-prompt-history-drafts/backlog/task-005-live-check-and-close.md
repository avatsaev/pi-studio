# Task 005 — Live check, docs, spec close

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Status:** backlog
- **Type:** test
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002, task-004

## Goal
Prove history, drafts and restore end to end and record it.

## Scope references
- `swe/features/composer-prompt-history.md` § Acceptance criteria
- `packages/workbench/AGENTS.md`, `swe/MAIN-SCOPE.md`, `swe/sprints/PLAN.md`

## What to build
- Browser check of every acceptance criterion; desktop app restart for drafts.
- Docs: draft persistence key and history rule in the workbench AGENTS.md.

## Out of scope
- None.

## Acceptance criteria
- [ ] Every spec acceptance criterion checked.
- [ ] Docs updated.

## Test / verification plan
- Full gates once.
- Dev daemon on a spare port (`PI_STUDIO_LISTEN=127.0.0.1:<port> npm run dev:daemon`, never the owner's 6767) and the web-client dev server against it; check in a browser; desktop webview where noted.
