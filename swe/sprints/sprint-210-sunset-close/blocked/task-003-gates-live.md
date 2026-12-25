# Task 003 — Gates, live check, close

- **Sprint:** sprints/sprint-210-sunset-close
- **Status:** blocked
- **Type:** test
- **Area:** whole repo
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002

## Goal
The removal is proven end to end.

## Scope references
- `swe/features/sunset-relay-web-client.md` § Acceptance criteria

## What to build
- All npm gates and `cargo xtask ci`.
- Desktop app on a copy of a folder with a relay entry; connect to a local, direct and SSH daemon.
- `npm run test:binary`; the daemon update check, because the CLI's start changed.
- Owner, after the release: `npm deprecate @av-pi-studio/relay`.

## Acceptance criteria
- [ ] Every acceptance criterion of the spec is ticked or listed as not seen.

## Test / verification plan
- The commands above. The user's own daemon is never restarted.

## Blocker
Blocked: the daemon update check needs containers (same full disk), and the desktop app was not run against live local, direct and SSH daemons. npm gates, `cargo xtask ci` and the binary smoke test passed.
