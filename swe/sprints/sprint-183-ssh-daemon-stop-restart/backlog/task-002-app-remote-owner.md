# Task 002 — App: a Stop forgets the daemon was seen up; a Restart reconnects the page

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** feature
- **Area:** desktop/apps/pistudiodesktop/src-tauri
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
After a remote Stop the app no longer believes the daemon is up, and a Restart that ends `running` tells the page to
connect again.

## Context / why
T6 and T7. `seen.up` is cleared only when the host refuses the daemon's port; after a Stop nothing dials, so a later
Retry (probe with `seen_up`) would answer `running` from memory. A Restart drops the page's socket; `started` is what
makes the page connect again after a Start.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T6, T7, § Behavior (`RemoteOwner.apply`)
- `desktop/apps/pistudiodesktop/src-tauri/src/daemons.rs` (`RemoteOwner::take`, `RemoteOwner::apply`)
- `desktop/apps/pistudiodesktop/src-tauri/src/ssh_session.rs` (`Seen`, `mark_up`, `mark_refused`, `seen_up`)
- `desktop/apps/pistudiodesktop/src-tauri/src/commands/tests/ssh_tests.rs` (in-process SSH server + daemon stand-in;
  its exec handler answers `daemon start` ~158)

## What to build
- `SshSessions::mark_down(&self, entry: &EntryId)`: clears `seen.up` for `entry` and sets `seen.probed` to it (the
  state is known; a refused port does not need another probe).
- `RemoteOwner`: remember which in-flight request is a Stop (alongside `starting`); `apply` calls
  `ssh.mark_down(entry)` when a Stop ends `Stopped`; `Restart` joins Start/Install/Update in the `starting` set so a
  `running` outcome calls `started`.
- `ssh_tests.rs`: the stand-in host answers `daemon stop` (`{"stopped":true}`, and the stand-in daemon stops
  accepting) and `daemon restart` (`{"up":true,…}`).
- `desktop/AGENTS.md` if it describes `RemoteOwner` / `seen_up` behavior.

## Out of scope
- Engine and supervisor (task-001); the page's reaction (task-003).

## Acceptance criteria
- [ ] Through `engine_command`: `daemon.remote.stop` on a running SSH entry ends `stopped`, and a following
      `daemon.remote.refresh` asks the host (facts command seen) and answers `stopped`, not `running`.
- [ ] `daemon.remote.restart` ends `running` and the "connect again" count rises by one (the counter
      `a_start_that_leaves_the_daemon_running_tells_the_page_to_connect_again` uses).
- [ ] A Stop that fails (`bad_output`) leaves `seen_up` as it was.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop ssh_tests`
- `cd desktop && cargo fmt --all && cargo clippy -p pistudiodesktop --all-targets -- -D warnings`
