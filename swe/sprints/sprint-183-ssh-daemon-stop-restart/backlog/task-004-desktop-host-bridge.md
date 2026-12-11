# Task 004 — Desktop host: `remote.stop` / `remote.restart` and the new states over the bridge

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** feature
- **Area:** desktop/apps/pistudiodesktop/src/host
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003

## Goal
The desktop app's `HostDaemons` implements the two new members and parses `stopping`, `foreign_daemon` and
`stop_failed` from the registry view.

## Context / why
The page reaches the engine only through `engine_command`; an unknown state shape makes `parseRemoteState` answer
`null`, which hides the row's state.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Public contract
- `desktop/apps/pistudiodesktop/src/host/daemons.ts` (`remote: { start, refresh, install, update }` ~235) + `daemons.test.ts` (~363–374)
- `desktop/apps/pistudiodesktop/src/host/daemons-view.ts` (`parseRemoteState`, `REMOTE_FAIL_REASONS`) + `daemons-view.test.ts`

## What to build
- `remote.stop: () => accepted("daemon.remote.stop")`, `remote.restart: () => accepted("daemon.remote.restart")`.
- `parseRemoteState`: `"stopping"` with the field-less states; `"foreign_daemon"` and `"stop_failed"` in
  `REMOTE_FAIL_REASONS`.

## Acceptance criteria
- [ ] `daemons.test.ts`: the engine calls for `remote.stop()` and `remote.restart()` are `{ id: "daemon.remote.stop" }`
      and `{ id: "daemon.remote.restart" }`; a rejection carries the engine's code.
- [ ] `daemons-view.test.ts`: `{"state":"stopping"}`, `{"state":"failed","reason":"foreign_daemon"}` and
      `{"state":"failed","reason":"stop_failed"}` parse; an unknown reason still answers `null`.

## Test / verification plan
- `npx vitest run desktop/apps/pistudiodesktop/src/host`
- `cd desktop/apps/pistudiodesktop && npm run check && npm run lint`; scoped `npx oxfmt`.
