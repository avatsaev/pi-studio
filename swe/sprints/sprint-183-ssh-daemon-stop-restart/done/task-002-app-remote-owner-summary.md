# Task 002 — App remote owner: forget a stopped daemon, count restarts — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
`SshSessions::mark_down(&EntryId)` (clears `seen.up`, sets `seen.probed`; the former private `Inner::mark_refused` renamed and reused by `daemon_refused`). `RemoteOwner`'s `starting` set became `UnderWay { starting, stopping }`: Start/Install/Update/Restart go into `starting`, Stop into `stopping`; a Restart ending `running` calls `started()`, a Stop ending `stopped` calls `mark_down` after `apply_remote` accepted the outcome. Stand-in host answers `daemon stop` and `daemon restart`; `Daemon::stop()`/`wait_stopped()` added to the stand-in daemon.

## Files created / changed
- `desktop/apps/pistudiodesktop/src-tauri/src/daemons.rs`
- `.../src/ssh_session.rs`
- `.../src/commands/tests/ssh_tests.rs` (5 new tests)
- `.../src/commands/tests/transport_tests.rs`
- `desktop/AGENTS.md` (line 107)

## How it satisfies the scope
After a Stop the app no longer remembers the daemon as up, so a following Install really starts it; a failed Stop keeps the memory; a Restart counts as a start for `connection_resume`; a foreign-version Restart runs nothing.

## Build & test results
Task-level (run by the implementing agent):
```
$ cargo test -p pistudiodesktop ssh_tests -> 32 passed (27 existing, 5 new), repeated 6 times, no flake
$ cargo test -p pistudiodesktop -> 288 passed
$ cargo fmt --all --check -> clean
$ cargo clippy -p pistudiodesktop --all-targets -- -D warnings -> clean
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
- [x] Stop on a running entry: `checking → stopping → stopped`, refresh reads facts again, Install then runs `daemon start` (also a refused-port test for `probed`).
- [x] Stop whose daemon keeps answering ends `failed(stop_failed)`; app still remembers it up.
- [x] Restart ends `running`, `started` 0 → 1, `daemon restart` seen once.
- [x] Restart against 0.0.150 vs binary 0.0.130 ends `failed(foreign_daemon)`, no command run, `started` stays 0.

## Follow-ups / TODO(verify)
- `mark_down` runs after `apply_remote`, so code reading `seen_up` right after `stopped` can briefly see `true`; tests wait for it.
- Stop tests use `daemon_version: Some("0.0.150")` on purpose: the health read only counts as answering with a version.
- `desktop/docs/architecture.md` gap was closed in task 005.
