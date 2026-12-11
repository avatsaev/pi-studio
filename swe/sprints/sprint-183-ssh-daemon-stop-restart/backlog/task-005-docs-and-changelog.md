# Task 005 — Documents and changelog fragment

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** docs
- **Area:** desktop/docs, changes, fern
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-001, task-002, task-003, task-004

## Goal
Every document that lists the remote daemon's commands and states says what was built, and the release notes
carry one line for users.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Public contract, § Behavior, § Known limit
- `desktop/docs/control-protocol.md` (rows `daemon.remote.start` / `.refresh` / `.install` / `.update` ~103–107)
- `desktop/docs/architecture.md` (`engine_command` allow list ~162; the remote queue paragraph ~370–390)
- `desktop/AGENTS.md` (check that task-001/002 left it truthful)
- `changes/` (format: `changes/README.md`)
- `fern/` pages describing the Daemons screen's SSH row, if any mention its buttons (grep `Install` / `SSH` in `fern/pages`)

## What to build
- Control protocol: rows for `daemon.remote.stop` and `.restart` (answer, the `checking` → `stopping` / `starting`
  states, errors; the commands never ask, the Daemons screen's buttons do), and `stopping`, `foreign_daemon`,
  `stop_failed` in the state lists.
- Architecture: the allow list and the remote queue paragraph name the two actions, the facts read before either,
  the version comparison before a Restart, the port check after a Stop, `mark_down`, the Restart → `started` rule,
  and the known limit (the PID in the host's folder, not the port).
- `changes/ssh-daemon-stop-restart.md`: `type: added`, `products: desktop`; e.g. "The Daemons screen can stop and
  restart the daemon on an SSH host, like the local one."

## Acceptance criteria
- [ ] No document lists the remote commands without the two new ones.
- [ ] The fragment passes the `Changelog` check (file name, front matter keys).

## Test / verification plan
- `grep -rn "daemon.remote" desktop/docs desktop/AGENTS.md` shows stop and restart wherever start is listed.
- `node scripts/release/changelog.mjs check --base origin/main` accepts the new fragment.
