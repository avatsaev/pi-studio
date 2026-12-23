# Task 001 — Remove the relay from the daemon

- **Sprint:** sprints/sprint-208-sunset-daemon-cli
- **Status:** done
- **Type:** refactor
- **Area:** server
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
The daemon has one way in: its own port.

## Scope references
- `packages/server/src/daemon/{relay-transport,relay-connection,relay-sessions,identity-files,bootstrap}.ts`
- `packages/server/src/config/daemon-config.ts`
- `packages/server/src/runtime/self.ts`
- `packages/server/src/ws/session.ts`

## What to build
- Delete the relay modules, `daemon.relay`, `app.baseUrl`, the `PI_STUDIO_RELAY_*` and `PI_STUDIO_APP_BASE_URL` variables, the keypair.
- R7: one warning for an old relay block; delete `daemon-keypair.json` at start.
- `tweetnacl` leaves the package.

## Acceptance criteria
- [x] An old `config.json` with `daemon.relay.enabled: true` starts, warns once and dials nothing.
- [x] No keypair file exists after a start.

## Test / verification plan
- `npm run build:server`; `npx vitest run packages/server/src/daemon packages/server/src/config packages/server/src/runtime`.
