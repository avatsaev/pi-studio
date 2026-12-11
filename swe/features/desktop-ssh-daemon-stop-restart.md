# Feature — Stop and restart an SSH host's daemon from the Daemons screen

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Status: **specified 2026-12-11, planned as sprint 183, not built.** Owner request: "stop and restart ssh daemon
> from daemon manager screen". T1–T9 are proposed here and taken as accepted when the plan was asked for.
> **Compatibility is not a concern** (owner, 2026-11-22).
> Dependencies: [desktop-ssh-daemon-install.md](desktop-ssh-daemon-install.md) (the remote supervisor, the host's
> facts, the binary at `<folder>/bin/current/pi-studio`, R6), [desktop-relay-ssh.md](desktop-relay-ssh.md) (the SSH
> entry, its session, `seen_up`), [desktop-daemon-registry.md](desktop-daemon-registry.md) (the local daemon's Stop and
> Restart, the window's reaction to a stop).
> Desktop rules: `desktop/AGENTS.md`, `desktop/docs/architecture.md`

## Purpose

The local daemon's row on the Daemons screen has Stop and Restart; an SSH entry's row has only Start, Install,
Update and Retry. To stop or restart a daemon on an SSH host the user opens a terminal on the host. With this
feature the current SSH entry's row offers **Stop** and **Restart** while its daemon runs, and they behave like the
local ones: Stop leaves the window disconnected on the Daemons screen, Restart reconnects when the daemon is back.

## Ground truth (checked 2026-12-11)

- Engine (`desktop/crates/engine/src/remote.rs`): `RemoteAction` is `Start`, `Probe`, `Install`, `Update`; commands
  `daemon.remote.start`, `.refresh`, `.install`, `.update`; `refusal(state, action)` decides what is offered; a
  request sets `starting` (Start) or `checking` (the others) and the session stays busy until the outcome is applied.
- Shell (`desktop/crates/shell/src/remote_supervisor.rs`): `carry_out_reporting` matches on the action; every command
  on the host runs `<folder>/bin/current/pi-studio --json -H 127.0.0.1:<port> daemon <verb>` (`scripts::daemon_command`)
  and `daemon_command` always parses the answer as `Command::Start`. `cli_answers::parse_answer` already knows
  `Command::Stop` (`{"stopped": bool}`) and `Command::Restart` (`{"up": …}`).
- App (`desktop/apps/pistudiodesktop/src-tauri/src/daemons.rs` `RemoteOwner`): a Start, Install or Update that ends
  `running` calls `started`, which emits a resume signal so the page connects again. `ssh_session.rs` keeps `seen.up`
  (the last open of the daemon's channel reached it); a probe with `seen_up` answers `running` without asking the host,
  and `seen.up` is cleared only when the host refuses the daemon's port.
- CLI: `daemon stop --json` prints `{"stopped":true|false}` and `{"stopped":false,"error":"still_running"}` when the
  process outlived the wait; `daemon restart` checks `config.json` before stopping, then stops through the shared PID
  file (an npm daemon too) and starts.
- Workbench: `remoteStateView` (`features/daemons/daemon-presentation.ts`) gives `running` no actions;
  `lifecycleReactions` (`daemon-lifecycle.ts`) leaves the connection only on the local daemon's `stopping`, and its
  `connect` reaction covers only the local daemon. A resume signal does nothing while the connection is `idle`
  (`lib/connection/resume-action.ts`).

## Non-goals

- Native menu items or shortcuts for the SSH daemon (the local daemon's are in `shell::menus`); the control socket gets
  the commands because every engine command is reachable there.
- Stopping or restarting a daemon the app's binary is not installed for (an npm daemon on a host without
  `<folder>/bin/current/pi-studio`): never run `pi-studio` from `PATH` (R6), never install without a click (D10).
- Stop or Restart for an SSH entry that is not the current one (the remote state exists only for the current entry).
- A question before stopping while file transfers or agents run (the local Stop asks nothing either).
- Changing how the local daemon reads `{"stopped":false,"error":"still_running"}` (see § Error handling).

## Decisions (proposed here)

| # | Decision | Why |
|---|---|---|
| T1 | New `RemoteAction::Stop` and `RemoteAction::Restart`; engine commands `daemon.remote.stop {}` and `daemon.remote.restart {}`, labels "Stop Remote Daemon" and "Restart Remote Daemon", `enabled` from `refusal` like Install and Update | One queue, one busy flag, one gate for every remote action |
| T2 | Stop is offered for `running` and `outdated`; Restart for `running` only. Refusal codes: `stop_not_offered`, `restart_not_offered`; `unsupported` and `not_installed` as today | A running old daemon can be stopped; restarting it starts the same old version, Update is the way forward |
| T3 | New `RemoteState::Stopping` (`{"state":"stopping"}`), set by the engine when Stop is accepted; Restart sets `starting` | The page can tell a stop under way, as for the local daemon |
| T4 | The supervisor reads the host's facts first. No binary while the app saw the daemon up → `failed { reason: "foreign_daemon" }`; no binary and not seen up → `not_installed`; unsupported → `unsupported`. Otherwise `daemon stop` / `daemon restart` through `daemon_command` with the answer parsed as `Command::Stop` / `Command::Restart` | R6: only the app's binary runs; the user is told why nothing happened and what to run on the host |
| T5 | Stop's `{"stopped": …}` → `stopped`; Restart's answer maps like Start's (`running`, `not_healthy`, `unprotected_bind`, `config_unreadable`, `bad_output`); a run failure maps through `fail_of` as today | The CLI's answers are already parsed; the remote and local daemons read them the same way |
| T6 | When a Stop ends `stopped`, the app forgets that it saw the daemon up (`SshSessions::mark_down(entry)`: `seen.up` cleared, `seen.probed` set to the entry) | Otherwise the next probe answers `running` from memory |
| T7 | A Restart that ends `running` calls `started` like a Start (the page is told to connect again) | The daemon's socket dropped during the restart |
| T8 | Workbench: `running` offers [Stop, Restart]; `outdated` offers [Update, Stop, Retry]; `stopping` is "Stopping…" (busy, no actions); `failed(foreign_daemon)` is "This daemon was not started by the app" with a notice naming `pi-studio daemon stop` on the host and Retry → refresh | Mirrors the local row; the notice gives the one way out |
| T9 | The window reacts as for the local daemon: the current SSH entry entering `stopping` → `leave` (disconnect without retry, open the screen); the SSH entry going `starting` / `installing` / `checking` → `running` while the connection is `idle` → `connect` | After a Stop the connection is `idle`, and a resume signal does nothing from `idle`: without T9 a Start after a Stop would leave the window unconnected |

## Public contract

### Engine and control protocol

| Command | Effect |
|---|---|
| `daemon.remote.stop {}` | `{"accepted": true}`; state `stopping`; the host runs `<folder>/bin/current/pi-studio --json -H 127.0.0.1:<daemonPort> daemon stop`. Errors `no_current`, `wrong_kind`, `busy`, `unsupported`, `not_installed`, `stop_not_offered` |
| `daemon.remote.restart {}` | `{"accepted": true}`; state `starting`; the host runs `… daemon restart`. Errors as Stop, with `restart_not_offered` |

Both are added to `shell::daemons::PAGE_COMMANDS` (the page's `engine_command` allow list).

```
RemoteState += stopping
RemoteFailReason += foreign_daemon        // code "foreign_daemon", is_install() = false
```

### Workbench host contract (`packages/workbench/src/host/types.ts`)

```ts
RemoteDaemonState: state "stopping" joins the field-less states; failed.reason gains "foreign_daemon"
HostDaemons.remote.stop(): Promise<void>      // resolves once accepted
HostDaemons.remote.restart(): Promise<void>
RemoteAction (daemon-presentation.ts): kind += "stop" | "restart"; call += "stop" | "restart"
```

## Behavior

```
carry_out(Stop | Restart, port, seen_up):
    facts = supported_facts()        → Err(state): return state        (unsupported, failed(exec_failed…))
    if facts.version is none:
        return seen_up ? failed(foreign_daemon) : not_installed
    Stop    → daemon_command(folder, port, "stop",    Command::Stop)     → stopped | failed(bad_output) | failed(<run failure>)
    Restart → daemon_command(folder, port, "restart", Command::Restart)  → running | failed(<reason>)

RemoteOwner.apply(entry, state):
    Stop and state == stopped       → ssh.mark_down(entry)
    Start | Install | Update | Restart and state == running → started()
```

The window during a Restart: its socket drops, the client retries, the host refuses the port for a moment
(`daemon_refused` probes once; the probe is refused `busy` and costs nothing), the Restart ends `running`,
`started` emits the resume signal and the client connects.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| The daemon on the host was started by the npm CLI and the app's binary is installed | Stop and Restart work through the shared PID file; Restart starts the app's binary |
| An npm daemon runs and the app's binary is not installed | `failed(foreign_daemon)` with the notice; nothing runs on the host |
| `daemon stop` answers `{"stopped":false}` (nothing was running) | `stopped` |
| `daemon stop` answers `{"stopped":false,"error":"still_running"}` | `stopped`, as the local daemon reads it today; the next dial or Retry finds it up. Recorded as a finding for both daemons |
| `daemon restart` with a damaged `config.json` on the host | `failed(config_unreadable)` with the file's path; the old daemon still runs (the CLI checks before stopping) |
| `daemon restart` whose old daemon does not exit | `{"up":false,"error":"still_running"}` → `failed(not_healthy)`, as the local daemon |
| The SSH session drops during a Stop | the run fails: `failed(exec_failed)` or the session's own reason, as Start |
| The user switches entries during a Stop | the outcome is dropped (`apply_remote_outcome` for a non-current entry) |
| Stop while another remote action runs | `busy` |
| A Stop asked from the control socket or the CLI's `run --cmd` | the window reacts the same way (T9 watches the state, not the button) |

## Dependencies on other specs

- `features/desktop-ssh-daemon-install.md`: facts, R6, `RemoteState`, the remote supervisor.
- `features/desktop-relay-ssh.md`: the SSH session and `seen_up`.
- `features/desktop-daemon-registry.md`: the local Stop/Restart this mirrors.

## Acceptance criteria

Proof is on Linux against a real OpenSSH host in a container, in the real webview (`desktop/docs/development.md`
§ The SSH entry in the real webview).

- [ ] The current SSH entry's row shows Stop and Restart while its daemon runs; no other entry's row does.
- [ ] Stop: the row shows "Stopping…", then "Stopped" with Start and Update; the window is disconnected and stays
      so; `pi-studio daemon status` on the host says not running.
- [ ] Start after a Stop: the daemon runs and the window connects without a reload.
- [ ] Restart: the row shows "Starting…", then "Running"; the daemon's PID on the host changed; the window
      reconnects by itself and an open chat keeps its history.
- [ ] A host whose daemon was started by the npm CLI with no app binary shows "This daemon was not started by the
      app" after Stop, with the `pi-studio daemon stop` notice; nothing was run on the host but the facts script.
- [ ] Restart with a damaged `config.json` on the host shows the config error and the old daemon still answers.
- [ ] `daemon.remote.stop` / `.restart` through the control socket behave as the buttons.
- [ ] The host's commands and output appear in no log (log lines name the action and the state only).

## TODO(verify)

- Whether the transport's retry during a Restart can dial the new daemon before `started` fires and leave two
  reconnects racing (expected harmless: the second finds the socket open).
- How long `daemon restart` takes on a host with many agents (the supervisor's `start` limit is used for it).
