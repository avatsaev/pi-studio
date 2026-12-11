# Task 003 — Workbench: SSH row Stop/Restart buttons and window lifecycle — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
Host contract: `"stopping"` state, `failed.reason` gains `foreign_daemon`/`stop_failed`, `HostDaemons.remote.stop()`/`.restart()`, error codes `stop_not_offered`/`restart_not_offered`. Presentation: `running` offers Stop and Restart, `outdated` offers Update, Stop and Retry, `stopping` shows busy "Stopping…"; new labels/notices and Retry → `refresh` for the two new reasons; `timeout` text reworded. Lifecycle: SSH `stopping` gives `leave`; `running` reached from `starting`/`installing`/`checking` gives `connect` while idle. Confirmation question before Stop/Restart (`runRemoteActionAsking`). Onboarding narrows the failed state's action; in-repo fake `test-daemons.ts` gains `stop`/`restart`.

## Files created / changed
- `packages/workbench/src/host/types.ts` and daemon presentation/lifecycle/screen/onboarding sources
- `packages/workbench/src/features/**/daemons-screen-actions.ts`, `DaemonsScreen.tsx`
- `packages/workbench/src/test/test-daemons.ts`
- tests: `daemon-presentation`, `daemons-screen-view`, `daemon-lifecycle`, `daemons-screen-actions`, `onboarding-flow`
- `packages/workbench/AGENTS.md`, `packages/workbench/README.md`

## How it satisfies the scope
Implements the sprint's row, notices and lifecycle rules; local Stop/Restart unchanged. No DOM test (repo convention); the build compiles against the new `call` union.

## Build & test results
Task-level (run by the implementing agent):
```
$ vitest run (scoped) -> 33 files, 649 tests passed
$ npx tsc -b packages/workbench -> clean
$ npm run build:workbench -> clean
$ npx oxlint / npx oxfmt (changed files) -> clean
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
- [x] `remoteStateView` tests for running, outdated, stopping, failed(foreign_daemon/stop_failed/timeout).
- [x] `remoteNotice` tests for the two new reasons.
- [x] `lifecycleReactions` tests incl. Stop then Start and `stop_failed` then Retry reconnect.
- [x] `runRemoteActionAsking` asks only for stop/restart; maps `stop_not_offered`, `restart_not_offered`, `busy`, `wrong_kind`; no → nothing called.
- [x] Onboarding: failed `foreign_daemon`/`stop_failed` offers Retry → `refresh`.
- [x] Daemons screen renders the two buttons (verified by build, no DOM test).

## Follow-ups / TODO(verify)
- The desktop webview typecheck failed until task 004 added `remote.stop`/`restart` (done).
- The workbench tsconfig excludes tests; checked with a throwaway config. One pre-existing error: `test-daemons.ts(345)` (`entry.ssh` possibly undefined).
- The connection switcher's Retry for an SSH `failed` state calls `connectCurrent`, not `remote.refresh` (see task 004 note).
