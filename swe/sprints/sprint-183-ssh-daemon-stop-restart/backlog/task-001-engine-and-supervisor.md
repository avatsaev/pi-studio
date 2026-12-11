# Task 001 — Engine and remote supervisor: Stop and Restart for the SSH daemon

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** feature
- **Area:** desktop/crates (model, engine, shell)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
`daemon.remote.stop` and `daemon.remote.restart` exist, are offered in the right states, and the remote
supervisor carries them out on the host with the app's binary, checking afterwards that a Stop stopped the daemon
this entry talks to.

## Context / why
T1–T5 and T10 of the spec. Model, engine and supervisor are one task because adding `RemoteAction` and `RemoteState`
variants breaks the exhaustive matches in `remote_supervisor.rs` (`carry_out_reporting`, `state_name`): the
workspace does not compile with only half of it.

`daemon stop` acts on the PID in the host's folder and ignores `-H`, so its answer says nothing certain about the
daemon on the entry's port: the port is asked afterwards (T5). The window leaves when it sees `stopping`, so that
state is reported only after the host's facts allow the command (T3).

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T1–T5, T10, § Public contract (Engine), § Behavior,
  § Error handling, § Known limit
- `desktop/crates/model/src/registry.rs` (`RemoteState` ~927, `RemoteFailReason` ~887, serde table test ~1193)
- `desktop/crates/engine/src/remote.rs` (`RemoteAction`, `request_remote`, `specs()`, `refusal`) + `remote/tests.rs`
- `desktop/crates/shell/src/remote_supervisor.rs` (`RemoteLimits`, `carry_out_reporting`, `running_state` for how the
  health hook is read, `daemon_command`, `state_name`) + `remote_supervisor/tests.rs` (scripted host replies)
- `desktop/crates/shell/src/remote_supervisor/scripts.rs` (`daemon_command(folder, port, verb)`)
- `desktop/crates/shell/src/services.rs` (`remote_daemon_version` hook)
- `desktop/crates/shell/src/daemons.rs` (`PAGE_COMMANDS`)
- Command id lists: `desktop/crates/shell/src/tests.rs` (~79), `desktop/apps/pistudiodesktop-cli/tests/cli.rs` (~79)

## What to build
- Model: `RemoteState::Stopping` (`{"state":"stopping"}`); `RemoteFailReason::{ForeignDaemon, StopFailed}` (codes
  `foreign_daemon`, `stop_failed`; `is_install()` false). Extend the serde table test.
- Engine: `RemoteAction::{Stop, Restart}`; commands `daemon.remote.stop` ("Stop Remote Daemon") and
  `daemon.remote.restart` ("Restart Remote Daemon") with `enabled` functions like Install/Update. `refusal`:
  Stop offered for `Running` and `Outdated`, else `stop_not_offered`; Restart offered for `Running`, else
  `restart_not_offered`; `Unsupported` → `unsupported` and `NotInstalled` → `not_installed` for both (keep the existing
  arm order: `Unsupported` first). `request_remote`: both show `Checking` on acceptance (the arm of Install/Update).
- Shell supervisor (`carry_out_reporting`, both actions take `seen_up` and `report`):
  - `supported_facts()`; no binary → `failed(ForeignDaemon)` when `seen_up`, else `NotInstalled`.
  - Restart: when the health hook answers a version that parses and differs from `facts.version` →
    `failed(ForeignDaemon)`; a version that cannot be read lets it run. Then `report(Starting)` and `daemon restart`
    parsed as `Command::Restart` with `limits.start`, mapped like Start. No prune.
  - Stop: `report(Stopping)`, `daemon stop` with the new `limits.stop`; a run failure → `failed(fail_of)` and the port
    is not asked; otherwise ask the health hook once: an answer → `failed(StopFailed)`; no answer →
    `Answer::Stopped` → `Stopped`, anything else → `failed(BadOutput)`.
  - `daemon_command` takes the `cli_answers::Command` to parse with and the limit; Start/Install keep
    `Command::Start` and `limits.start`.
  - `RemoteLimits.stop` (default a new `REMOTE_STOP_TIMEOUT` of 30 s beside the other remote constants).
  - `state_name`: `stopping`.
- `PAGE_COMMANDS` and both command-id test lists gain the two ids.
- `desktop/AGENTS.md` (the engine/shell lines naming the remote commands, states and reasons).

## Out of scope
- The app's `RemoteOwner` and `SshSessions` (task-002); the page (task-003, task-004); `desktop/docs/*` (task-005).
- `cli_answers::parse_answer` and the local supervisor: unchanged.

## Acceptance criteria
- [ ] Engine tests: the refusal table for Stop and Restart across every `RemoteState`; `busy` while another action is
      in flight; `wrong_kind` / `no_current`; an accepted Stop and an accepted Restart both show `checking`;
      `command.list` reports the two commands with the right `enabled` reason.
- [ ] Supervisor tests (scripted host and a scripted health hook), Stop:
      runs `'<folder>/bin/current/pi-studio' --json -H 127.0.0.1:<port> daemon stop` with the stop limit;
      `{"stopped":true}` and `{"stopped":false}` with a silent port give `stopped`; any stop answer with the port
      still answering gives `stop_failed`; `still_running` with a silent port gives `stopped`; a run failure gives
      its `fail_of` reason and the hook is not called; without a hook the port counts as silent.
- [ ] Supervisor tests, Restart: runs `… daemon restart` with the start limit and maps the answers as Start's
      (`running`, `not_healthy`, `unprotected_bind`, `config_unreadable` with the path, `bad_output`); a running
      version different from the binary's gives `foreign_daemon` and no daemon command runs; an equal or unreadable
      version runs it.
- [ ] Both: no binary + `seen_up` → `foreign_daemon`, no binary and not seen → `not_installed`, an unsupported host →
      `unsupported`, and in each no daemon command runs **and `report` was not called** (no `stopping`, no
      `starting`); otherwise `report` got exactly `stopping` (Stop) or `starting` (Restart) before the command.
- [ ] Model serde round-trips `stopping`, `foreign_daemon` and `stop_failed`.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop-model -p pistudiodesktop-engine -p pistudiodesktop-shell`
- `cd desktop && cargo test -p pistudiodesktop-cli --test cli` (the id list)
- `cd desktop && cargo fmt --all && cargo clippy -p pistudiodesktop-engine -p pistudiodesktop-shell --all-targets -- -D warnings`
- The full `cargo xtask ci` runs once at the sprint's end (task-006).

## Notes
- The app crate `desktop/apps/pistudiodesktop/src-tauri` may need a match arm if it matches `RemoteAction`
  exhaustively; if so, add only what compiles it and leave the behavior to task-002.
- Never log the host's output; log lines keep the `{action:?} gave {state_name}` form.
- The health hook reads over the SSH session that just ran the command (`existing_lease`); a session that dropped
  answers nothing, which is why a run failure never reaches the port check.
