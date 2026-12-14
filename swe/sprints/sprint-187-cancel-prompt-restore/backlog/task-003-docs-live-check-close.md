# Task 003 — Docs, changelog, live check, gates, spec close

- **Sprint:** sprints/sprint-187-cancel-prompt-restore
- **Status:** backlog
- **Type:** test + docs
- **Area:** workbench docs, swe, changes
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Documented, changelogged and seen working against the dev daemon and once against real Pi.

## Scope references
- `swe/features/cancel-prompt-restore.md` § Acceptance criteria, § TODO(verify) (mock `#stream`)
- `swe/features/composer-ui.md` (Stop / Escape rows; the shortcut table's "Interrupt agent | Escape"
  row is only true with focus in the composer and a double press: correct it)
- `swe/features/composer-prompt-history.md` § failed-send restore (cross-link the cancel restore)
- `packages/workbench/AGENTS.md` (composer section)

## What to build
- Doc updates above; `changes/stop-puts-prompt-back.md` (`type: added`, `products: desktop`).
- Live check: `npm run dev:daemon` + web client, mock `#stream` prompt (confirm the mock honours
  `interrupt` with `turn_canceled`; if not, note it and use real Pi), two browser windows for the
  other-window case; once with real Pi (throwaway `PI_STUDIO_HOME`, set per command).
- Gates: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`.
- Tick spec criteria; mark the spec built in `swe/MAIN-SCOPE.md`; update `swe/sprints/PLAN.md`.

## Acceptance criteria
- [ ] Every spec acceptance criterion ticked with evidence or left open with a reason.
- [ ] Gates green; fragment passes the changelog check.
