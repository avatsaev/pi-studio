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
supervisor carries them out on the host with the app's binary.

## Context / why
T1–T5 of the spec. Model, engine and supervisor are one task because adding `RemoteAction` and `RemoteState`
variants breaks the exhaustive matches in `remote_supervisor.rs` (`carry_out_reporting`, `state_name`): the
workspace does not compile with only half of it.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T1–T5, § Public contract (Engine), § Behavior,
  § Error handling
- `desktop/crates/model/src/registry.rs` (`RemoteState` ~927, `RemoteFailReason` ~887, serde table test ~1193)
- `desktop/crates/engine/src/remote.rs` (`RemoteAction`, `request_remote`, `specs()`, `refusal`) + `remote/tests.rs`
- `desktop/crates/shell/src/remote_supervisor.rs` (`carry_out_reporting`, `daemon_command`, `state_name`) +
  `remote_supervisor/tests.rs` (scripted host replies)
- `desktop/crates/shell/src/remote_supervisor/scripts.rs` (`daemon_command(folder, port, verb)`)
- `desktop/crates/shell/src/daemons.rs` (`PAGE_COMMANDS`)
- Command id lists: `desktop/crates/shell/src/tests.rs` (~79), `desktop/apps/pistudiodesktop-cli/tests/cli.rs` (~79)

## What to build
- Model: `RemoteState::Stopping` (`{"state":"stopping"}`); `RemoteFailReason::ForeignDaemon` (code
  `foreign_daemon`, `is_install()` false). Extend the serde table test.
- Engine: `RemoteAction::{Stop, Restart}`; commands `daemon.remote.stop` ("Stop Remote Daemon") and
  `daemon.remote.restart` ("Restart Remote Daemon") with `enabled` functions like Install/Update. `refusal`:
  Stop offered for `Running` and `Outdated`, else `stop_not_offered`; Restart offered for `Running`, else
  `restart_not_offered`; `Unsupported` → `unsupported` and `NotInstalled` → `not_installed` for both (keep the existing
  arm order: `Unsupported` first). `request_remote`: Stop sets `Stopping`, Restart sets `Starting`.
- Shell supervisor: `carry_out_reporting` handles `Stop` and `Restart`: `supported_facts()`; no binary →
  `failed(ForeignDaemon)` when `seen_up`, else `NotInstalled`; otherwise `daemon_command` with verb `stop` /
  `restart`. `daemon_command` takes the `cli_answers::Command` to parse with (Start/Install keep `Command::Start`);
  `Answer::Stopped` from a Stop → `RemoteState::Stopped`; from a Start/Restart → `failed(BadOutput)` as today.
  No prune after a Restart. `state_name`: `stopping`.
- `PAGE_COMMANDS` and both command-id test lists gain the two ids.
- `desktop/AGENTS.md` (the engine/shell lines naming the remote commands and states).

## Out of scope
- The app's `RemoteOwner` and `SshSessions` (task-002); the page (task-003, task-004); `desktop/docs/*` (task-005).

## Acceptance criteria
- [ ] Engine tests: the refusal table for Stop and Restart across every `RemoteState`; `busy` while another action is
      in flight; `wrong_kind` / `no_current`; accepted Stop shows `stopping`, accepted Restart shows `starting`;
      `command.list` reports the two commands with the right `enabled` reason.
- [ ] Supervisor tests (scripted host): Stop runs `'<folder>/bin/current/pi-studio' --json -H 127.0.0.1:<port> daemon stop`
      and `{"stopped":true}` and `{"stopped":false}` give `stopped`; Restart runs `… daemon restart` and the
      Start answers map as Start's (`running`, `not_healthy`, `unprotected_bind`, `config_unreadable` with the path,
      `bad_output`); no binary + `seen_up` → `foreign_daemon` and no daemon command runs; no binary, not seen → 
      `not_installed`; an unsupported host → `unsupported`; a run failure → its `fail_of` reason.
- [ ] Model serde round-trips `stopping` and `foreign_daemon`.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop-model -p pistudiodesktop-engine -p pistudiodesktop-shell`
- `cd desktop && cargo test -p pistudiodesktop-cli --test cli` (the id list)
- `cd desktop && cargo fmt --all && cargo clippy -p pistudiodesktop-engine -p pistudiodesktop-shell --all-targets -- -D warnings`
- The full `cargo xtask ci` runs once at the sprint's end (task-006).

## Notes
- The app crate `desktop/apps/pistudiodesktop/src-tauri` may need a match arm if it matches `RemoteAction`
  exhaustively; if so, add only what compiles it and leave the behavior to task-002.
- Never log the host's output; log lines keep the `{action:?} gave {state_name}` form.
