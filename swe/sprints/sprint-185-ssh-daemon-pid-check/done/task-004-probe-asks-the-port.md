# Task 004 — A probe of a daemon the app has not reached asks its port; finding it running reconnects the page

- **Sprint:** sprints/sprint-185-ssh-daemon-pid-check
- **Status:** done
- **Type:** fix
- **Depends on:** none
- **Blocks:** none

## Goal
After a first connect that failed before the port was asked (e.g. `auth_failed`), a probe reported `stopped` / `not_installed`
from the host folder alone, though a daemon answered on the entry's port, and a probe that finds it running never redialled
the page (`closed` window, no `connection_resume`). Seen in s185/t003's live run.

## What to build
- `remote_supervisor.rs` `probe`: without `seen_up`, after the facts script ask the port (`daemon_health`); a daemon that
  answers is `running` / `outdated` (D15); a silent port keeps `not_installed` / `stopped`.
- `daemons.rs` `RemoteOwner::take`: a Probe without `seen_up` joins `UnderWay::starting`, so a `running` outcome calls `started`.

## Acceptance criteria
- [x] Unit test: unseen probe with a port answering 0.0.143 / 0.0.142 / nothing → `running` / `outdated` / `stopped`.
- [x] Docs: `desktop/docs/architecture.md` probe paragraph, spec line, `changes/ssh-retry-finds-running-daemon.md`.

## Verification (minimal by owner request)
`cargo test -p pistudiodesktop-shell` (432 passed); `cargo xtask ci` all 8 steps passed. No live run.
