# Task 002 — Remove relay from the desktop frontend host

- **Sprint:** sprints/sprint-207-sunset-ui-web-client
- **Status:** done
- **Type:** refactor
- **Area:** desktop frontend
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
The page's host has one transport rule for every entry.

## Scope references
- `desktop/apps/pistudiodesktop/src/host/{connection,proxied-transport,daemons,daemons-view}.ts` and tests
- `desktop/apps/pistudiodesktop/vite.config.ts`

## What to build
- Remove `RelayConnectError` handling, the `relay` kind and the relay alias.

## Acceptance criteria
- [x] `npm run check && npm run lint && npm test` pass in `apps/pistudiodesktop`.

## Test / verification plan
- The three commands above.
