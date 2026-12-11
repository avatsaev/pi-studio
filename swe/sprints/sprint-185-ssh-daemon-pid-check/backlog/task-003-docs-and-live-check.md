# Task 003 — Docs, changelog, live check of the known-limit case; gates; spec close

- **Sprint:** sprints/sprint-185-ssh-daemon-pid-check
- **Status:** backlog
- **Type:** test + docs
- **Area:** desktop docs, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002

## Goal
The documents say Stop/Restart refuse a daemon from another folder, and the known-limit case is seen fixed live.

## Scope references
- `desktop/docs/architecture.md` (Stop and Restart paragraph, known limit), `desktop/docs/control-protocol.md` (`foreign_daemon`)
- `desktop/docs/platform-checks.md` (sprint-183 section), `swe/features/desktop-ssh-daemon-stop-restart.md` § Known limit
- `changes/` (format: `changes/README.md`)

## What to build
- Rewrite the known-limit text in the spec and desktop docs: now refused as `foreign_daemon` when the daemon reports
  its PID; still the old behaviour against a daemon older than this release.
- Amend `changes/ssh-daemon-stop-restart.md` (not yet released) rather than adding a fragment.
- Live check, only the known-limit case: a daemon on the entry's port from another folder plus a second daemon in the
  default folder; Stop and Restart answer "This daemon was not started by the app" and both PIDs are unchanged. Record
  it under the sprint-183 section of `platform-checks.md`.
- Close: spec text, PLAN.md open question.

## Acceptance criteria
- [ ] The known-limit case seen refused live, both PIDs unchanged.
- [ ] Gates: `npm run typecheck`, `npm run lint`, `npm test`, `cd desktop && cargo fmt --all && cargo xtask ci`.

## Notes
- Minimal testing by owner request: no other live rows re-run.
