# Task 001 — Daemon: `/api/health` reports its PID

- **Sprint:** sprints/sprint-185-ssh-daemon-pid-check
- **Status:** backlog
- **Type:** feature
- **Area:** server
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
`GET /api/health` answers `{"status":"ok","version":"<x.y.z>","pid":<number>}` so a client can tell which process
holds the port.

## Context / why
`features/desktop-ssh-daemon-stop-restart.md` § Known limit: `daemon stop` / `restart` act on the PID in the host's
folder, which may not be the daemon on the entry's port. The app needs the port's PID to compare (task-002).

## Scope references
- `packages/server/src/http/http-server.ts` (health handler, line ~38; module doc line ~11)
- `packages/server/src/http/http-server.test.ts` (existing health test)
- Spec § PID check (added with this sprint)

## What to build
- Add `pid: process.pid` to the health JSON. Additive; no other field changes.
- Update the module doc comment and `packages/server/AGENTS.md` where it describes the health answer.

## Acceptance criteria
- [ ] `/api/health` answers `pid` equal to the daemon's `process.pid`.

## Test / verification plan
- Minimal: extend the existing health test with one `pid` assertion. `npx vitest run packages/server/src/http/http-server.test.ts`.

## Notes
- Minimal testing by owner request (2026-12-11).
