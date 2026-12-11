# Task 002 — Desktop: Stop and Restart refuse when the port's daemon is not the folder's

- **Sprint:** sprints/sprint-185-ssh-daemon-pid-check
- **Status:** backlog
- **Type:** feature
- **Area:** desktop (shell crate, app)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Before Stop or Restart of an SSH entry's daemon, the remote supervisor compares the PID the daemon on the entry's port
reports with the PID in the host folder's `pi-studio.pid`. When both are known and differ, it answers
`failed(foreign_daemon)` and runs no daemon command. When either is unknown (an older daemon without `pid`, no PID
file), it behaves as today.

## Context / why
Closes § Known limit of `features/desktop-ssh-daemon-stop-restart.md`. Reusing `foreign_daemon` ("This daemon was not
started by the app") avoids a new reason through model, engine, workbench and host: the daemon on the port is indeed
not the one the app's folder started.

## Scope references
- `desktop/crates/shell/src/remote_supervisor/scripts.rs` (`FACTS_SCRIPT`, `Facts`, its parser)
- `desktop/crates/shell/src/remote_supervisor.rs` (`stop_action`, `restart_action`, `daemon_answer`, `running_version`)
- `desktop/crates/shell/src/services.rs` (`RemoteDaemonVersionHook`)
- `desktop/apps/pistudiodesktop/src-tauri/src/ssh_session.rs` (`daemon_version_blocking`, `remote_daemon_version_hook`)
- `desktop/apps/pistudiodesktop/src-tauri/src/daemon_health.rs` (`parse`)
- `desktop/crates/shell/src/remote_supervisor/tests.rs`, `desktop/apps/pistudiodesktop/src-tauri/src/commands/tests/ssh_tests.rs` (stand-ins)

## What to build
- Facts script also prints `pi-studio-fact:pid=<contents of $dir/pi-studio.pid>` (empty when absent); `Facts` gains
  `pid: Option<u32>`.
- The health hook returns the daemon's version and its `pid` (e.g. a small `DaemonHealth { version, pid: Option<u32> }`)
  instead of the version alone; `daemon_health::parse` reads `pid`. Rename the hook if the name no longer fits
  (clean cutover, all callers).
- `stop_action` and `restart_action`: after the facts, if the port's PID and the folder's PID are both known and differ,
  return `failed(ForeignDaemon)` before reporting `stopping` / `starting`.
- The rest of Stop/Restart (version rule, port check after a Stop) is unchanged.

## Acceptance criteria
- [ ] Stop and Restart with differing PIDs answer `foreign_daemon`, run no `daemon` command and report no
      `stopping` / `starting`.
- [ ] Matching PIDs, or a missing one on either side, behave as before (existing tests stay green).

## Test / verification plan
- Minimal: one supervisor test for Stop with differing PIDs (Restart shares the check). Adjust existing stand-ins to the
  new hook type. `cargo test -p pistudiodesktop-shell`, `cargo test -p pistudiodesktop ssh_tests`, clippy on both.

## Notes
- Minimal testing by owner request (2026-12-11).
