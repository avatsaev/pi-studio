# Task 004 — Desktop host bridge: remote.stop and remote.restart — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
`remote.stop`/`remote.restart` call `accepted("daemon.remote.stop")`/`accepted("daemon.remote.restart")`; `parseRemoteState` accepts `stopping`; `REMOTE_FAIL_REASONS` gains `foreign_daemon` and `stop_failed`; `stop_not_offered`/`restart_not_offered` added to the `CODES` record so rejections are coded errors.

## Files created / changed
- `desktop/apps/pistudiodesktop/src/host/daemons.ts` (+ `daemons.test.ts`)
- `desktop/apps/pistudiodesktop/src/host/daemons-view.ts` (+ `daemons-view.test.ts`)

## How it satisfies the scope
TypeScript only; completes the `HostDaemons` contract from task 003. The `CODES` addition was not in the task file but `tsc -b` failed without it. `resolveCurrent` is a pass-through to Rust, so no TS change for `stop_failed`.

## Build & test results
Task-level (run by the implementing agent):
```
$ cd desktop/apps/pistudiodesktop && npx vitest run src/host -> 13 files, 272 tests passed
$ npm run check (tsc -b) -> pass
$ npm run lint -> pass, no warnings
$ npx oxfmt -> not runnable (desktop/** is ignored by root .oxfmtrc.json); style matched by hand
```
Sprint-end gate (run by the orchestrator on the combined tree, after every code task):
```
$ npm run build            -> success
$ npm run typecheck        -> success (tsc -b)
$ npm run lint             -> 0 errors (pre-existing warnings only: daemon-client.ts no-underscore-dangle, Attachments.tsx prefer-add-event-listener)
$ npm run fmt:check        -> All matched files use the correct format (1484 files)
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed (fmt, web, clippy, layers, test, panic_hunt, doctest, wasm)
```

## Acceptance criteria
- [x] Engine calls are `{ id: "daemon.remote.stop" }` / `{ id: "daemon.remote.restart" }`.
- [x] `stop_not_offered`/`restart_not_offered` rejections carry their code.
- [x] `parseRemoteState` accepts `stopping`, `foreign_daemon`, `stop_failed`; unknown reason gives `null`.

## Follow-ups / TODO(verify)
- The task's root-relative vitest path finds no tests (root config only includes `packages/*`); run from the app directory.
