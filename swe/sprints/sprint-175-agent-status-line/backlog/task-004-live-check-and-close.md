# Task 004 — Live check, docs, spec close

- **Sprint:** sprints/sprint-175-agent-status-line
- **Status:** backlog
- **Type:** test
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003

## Goal
Prove the status line end to end and record it.

## Scope references
- `swe/features/agent-status-line.md` § Acceptance criteria
- `packages/workbench/AGENTS.md`, `packages/workbench/README.md` (if it mentions the sweep), `swe/MAIN-SCOPE.md`, `swe/sprints/PLAN.md`

## What to build
- Run every acceptance criterion of the spec in a browser against the mock provider (`#tool shell`, `#stream reasoning`, plain text, `/compact`, `#ask`), with reduced motion on and a narrow pane.
- Update the workbench AGENTS.md (status line invariant; `TurnProgressBar` gone; Esc rule) and the spec's status line.

## Out of scope
- Real Pi turn (optional, note if not done).

## Acceptance criteria
- [ ] Every spec acceptance criterion checked and ticked in the spec.
- [ ] Docs updated.

## Test / verification plan
- Full gates once: `npm run typecheck`, `npm run lint`, `npm run fmt:check`, `npm test`.
- Dev daemon on a spare port (`PI_STUDIO_LISTEN=127.0.0.1:<port> npm run dev:daemon`, never the owner's 6767) and the web-client dev server against it; check in a browser; desktop webview where noted.
