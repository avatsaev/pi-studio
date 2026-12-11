# Task 002 — App: a Stop forgets the daemon was seen up; a Restart reconnects the page

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** feature
- **Area:** desktop/apps/pistudiodesktop/src-tauri
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
After a remote Stop that stopped the daemon the app no longer believes it is up, a Stop that did not keeps what the
app knew, and a Restart that ends `running` tells the page to connect again.

## Context / why
T6 and T7. `seen.up` is cleared only when the host refuses the daemon's port; after a Stop nothing dials, so a later
probe, or an Install (`install_action` returns `running_state()` when `seen_up`), would answer `running` from memory.
After `stop_failed` the opposite matters: Retry's probe must still find the daemon up so the window reconnects. A
Restart drops the page's socket; `started` is what makes the page connect again after a Start.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T6, T7, § Behavior (`RemoteOwner.apply`)
- `desktop/apps/pistudiodesktop/src-tauri/src/daemons.rs` (`RemoteOwner::take`, `progress`, `apply`)
- `desktop/apps/pistudiodesktop/src-tauri/src/ssh_session.rs` (`Seen`, `mark_up`, `mark_refused`, `seen_up`,
  `daemon_version_blocking`)
- `desktop/apps/pistudiodesktop/src-tauri/src/commands/tests/ssh_tests.rs` (in-process SSH server + daemon stand-in
  that answers `/api/health` with the version a test sets; its exec handler answers `daemon start` ~158)

## What to build
- `SshSessions::mark_down(&self, entry: &EntryId)`: clears `seen.up` for `entry` and sets `seen.probed` to it (the
  state is known; a refused port does not need another probe).
- `RemoteOwner`: remember which in-flight request is a Stop (alongside `starting`); `apply` calls
  `ssh.mark_down(entry)` only when a Stop ends `Stopped`; `Restart` joins Start/Install/Update in the `starting` set
  so a `running` outcome calls `started`.
- `ssh_tests.rs`: the stand-in host answers `daemon stop` (`{"stopped":true}`, and the stand-in daemon stops
  accepting; a variant that answers and keeps the daemon up) and `daemon restart` (`{"up":true,…}`).
- `desktop/AGENTS.md` if it describes `RemoteOwner` / `seen_up` behavior.

## Out of scope
- Engine and supervisor (task-001); the page's reaction (task-003).

## Acceptance criteria
- [ ] Through `engine_command`: `daemon.remote.stop` on a running SSH entry passes `stopping` and ends `stopped`; a
      following `daemon.remote.refresh` asks the host (facts command seen) and answers `stopped`, and a following
      `daemon.remote.install` does not answer `running` from memory.
- [ ] A Stop whose daemon keeps answering ends `failed(stop_failed)`; a following `daemon.remote.refresh` answers
      `running` (the app still remembers it up).
- [ ] `daemon.remote.restart` ends `running` and the "connect again" count rises by one (the counter
      `a_start_that_leaves_the_daemon_running_tells_the_page_to_connect_again` uses).
- [ ] A Restart against a stand-in daemon whose health version differs from the host's binary ends
      `failed(foreign_daemon)`, no `daemon restart` was run and the count does not rise.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop ssh_tests`
- `cd desktop && cargo fmt --all && cargo clippy -p pistudiodesktop --all-targets -- -D warnings`
