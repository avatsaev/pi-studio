# Task 001 — Engine and remote supervisor: Stop and Restart for the SSH daemon — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
`RemoteState::Stopping` and `RemoteFailReason::{ForeignDaemon, StopFailed}` (codes `stopping`, `foreign_daemon`, `stop_failed`; `is_install()` false for both). Engine commands `daemon.remote.stop` (offered for `Running`/`Outdated`, else `stop_not_offered`) and `daemon.remote.restart` (offered for `Running`, else `restart_not_offered`); both show `Checking` when accepted. Supervisor `stop_action`/`restart_action`: Stop runs `daemon stop` (new `limits.stop`, 30 s) then asks the health hook once (answer → `stop_failed`, silence + `{"stopped":…}` → `stopped`, else `bad_output`); Restart refuses with `foreign_daemon` when the running version differs from the binary's, else reports `starting` and runs `daemon restart` with the start limit. No binary gives `foreign_daemon` if the app saw the daemon up, else `not_installed`.

## Files created / changed
- `desktop/crates/model/src/registry.rs`
- `desktop/crates/engine/src/remote.rs` (+ `remote/tests.rs`)
- `desktop/crates/shell/src/remote_supervisor.rs` (+ `tests.rs`, `scripts.rs` doc comment)
- `desktop/crates/shell/src/daemons.rs` (`"stop"`/`"restart"` in the request wire form + round-trip test)
- `desktop/crates/shell/src/tests.rs`, `desktop/apps/pistudiodesktop-cli/tests/cli.rs` (command-id lists)
- `desktop/AGENTS.md`

## How it satisfies the scope
Adds the two commands, states and reasons the sprint spec calls for, with `enabled` functions like Install/Update. Beyond the task file: `shell/src/daemons.rs` needed the two requests in its wire form or the owner-thread round trip would drop them. The app crate needed no change.

## Build & test results
Task-level (run by the implementing agent):
```
$ cargo test -p pistudiodesktop-model -p pistudiodesktop-engine -p pistudiodesktop-shell -> model 60, engine 132, shell 430 passed
$ cargo test -p pistudiodesktop-cli --test cli -> 10 passed
$ cargo fmt --all --check -> OK
$ cargo clippy -p pistudiodesktop-engine -p pistudiodesktop-shell --all-targets -- -D warnings -> clean
$ cargo check -p pistudiodesktop --all-targets -> compiles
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
- [x] Engine refusal table for Stop/Restart across every `RemoteState`, `busy`, `wrong_kind`/`no_current`, accepted → `checking`, `command.list` `enabled`/`reason`.
- [x] Supervisor Stop tests: exact command and 30 s limit, `stopped`/`stop_failed`/run-failure mapping, no hook means silent port.
- [x] Supervisor Restart tests: exact command and 90 s limit, Start's mapping, `foreign_daemon` on differing version with no command run.
- [x] Both actions: no binary / unsupported / unreadable facts handled, nothing reported or run.
- [x] Model serde round-trips and codes, `is_install() == false`.

## Follow-ups / TODO(verify)
- None open; `desktop/docs/architecture.md` was brought up to date in task 005.
