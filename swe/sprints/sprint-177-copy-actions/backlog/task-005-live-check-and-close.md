# Task 005 — Live check (browser and desktop), docs, spec close

- **Sprint:** sprints/sprint-177-copy-actions
- **Status:** backlog
- **Type:** test
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003, task-004

## Goal
Prove the copy actions in both hosts and record it.

## Scope references
- `swe/features/timeline-copy-actions.md` § Acceptance criteria
- `packages/workbench/AGENTS.md`, `swe/MAIN-SCOPE.md`, `swe/sprints/PLAN.md`

## What to build
- Browser and desktop webview: every acceptance criterion, a table pasted into a spreadsheet, a non-secure-context browser (LAN address) for the fallback.

## Out of scope
- None.

## Acceptance criteria
- [ ] Every spec acceptance criterion checked.
- [ ] Docs updated.

## Test / verification plan
- Full gates once.
- Dev daemon on a spare port (`PI_STUDIO_LISTEN=127.0.0.1:<port> npm run dev:daemon`, never the owner's 6767) and the web-client dev server against it; check in a browser; desktop webview where noted.
