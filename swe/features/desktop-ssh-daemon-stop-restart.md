# Feature — Stop and restart an SSH host's daemon from the Daemons screen

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Status: **built and closed 2026-12-11, sprint 183; proven live on Linux against a real OpenSSH host (`desktop/docs/platform-checks.md` § SSH daemon Stop and Restart); macOS and Windows hosts not run.** Owner request: "stop and restart ssh daemon
> from daemon manager screen". T1–T11 are proposed here and taken as accepted when the plan was asked for; T3–T5,
> T8 and T9 were revised and T10 added after a review against the code the same day, and T11 (a question before
> Stop and Restart) was added at the owner's request after it (§ Review findings).
> **Compatibility is not a concern** (owner, 2026-11-22).
> Dependencies: [desktop-ssh-daemon-install.md](desktop-ssh-daemon-install.md) (the remote supervisor, the host's
> facts, the binary at `<folder>/bin/current/pi-studio`, R6, D15, P11), [desktop-relay-ssh.md](desktop-relay-ssh.md)
> (the SSH entry, its session, `seen_up`), [desktop-daemon-registry.md](desktop-daemon-registry.md) (the local
> daemon's Stop and Restart, the window's reaction to a stop).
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
- Shell (`desktop/crates/shell/src/remote_supervisor.rs`): `carry_out_reporting` matches on the action and tells
  `report` the states a request passes through; every command on the host runs
  `<folder>/bin/current/pi-studio --json -H 127.0.0.1:<port> daemon <verb>` (`scripts::daemon_command`) with the
  `start` limit (90 s), and `daemon_command` always parses the answer as `Command::Start`.
  `cli_answers::parse_answer` already knows `Command::Stop` (`{"stopped": bool}`) and `Command::Restart` (`{"up": …}`).
  The hook `services.remote_daemon_version` asks `GET /api/health` of the entry's daemon port over the SSH session
  and answers the version, or nothing when the port does not answer (`ssh_session.rs` `daemon_version_blocking`).
- App (`desktop/apps/pistudiodesktop/src-tauri/src/daemons.rs` `RemoteOwner`): a Start, Install or Update that ends
  `running` calls `started`, which emits a resume signal so the page connects again. `ssh_session.rs` keeps `seen.up`
  (the last open of the daemon's channel reached it); a probe with `seen_up` answers `running` without asking the host (without it, the probe asks the port after the facts script and uses a daemon that answers; sprint 185),
  an Install with `seen_up` does the same (`remote_supervisor.rs` `install_action`), and `seen.up` is cleared only
  when the host refuses the daemon's port.
- CLI (`packages/cli/src/daemon-control.ts` `stopDaemon`): `daemon stop` signals the PID recorded in
  `<home>/pi-studio.pid` and **ignores `-H`**; it prints `{"stopped":true}`, `{"stopped":false}` (no PID file) or
  `{"stopped":false,"error":"still_running"}` after a 15 s wait. `daemon restart` checks `config.json`, stops the same
  way (an npm daemon too: the PID file is shared) and starts. The PID file holds the PID only, and `/api/health`
  answers `{status, version}`: nothing ties the PID in the folder to the daemon on a port.
- Workbench: `remoteStateView` (`features/daemons/daemon-presentation.ts`) gives `running` no actions; a failure
  that is not an install failure gets Retry → `start`, and `timeout` reads "Did not start in time".
  `lifecycleReactions` (`daemon-lifecycle.ts`) leaves the connection only on the local daemon's `stopping`, and its
  `connect` reaction covers only the local daemon. `leave` is the store's manual disconnect: no resume signal
  reconnects after it (`lib/connection/resume-action.ts`: `managerActive` false → `none`).

## Non-goals

- Native menu items or shortcuts for the SSH daemon (the local daemon's are in `shell::menus`); the control socket gets
  the commands because every engine command is reachable there.
- Stopping or restarting a daemon the app's binary is not installed for (an npm daemon on a host without
  `<folder>/bin/current/pi-studio`): never run `pi-studio` from `PATH` (R6), never install without a click (D10).
- Stop or Restart for an SSH entry that is not the current one (the remote state exists only for the current entry).
- Counts in the question (agents, terminals, transfers): T11 asks with a fixed text, as the local Stop does. A question
  from the control socket or the CLI's `run --cmd`: they never ask, as for the local daemon.
- Telling for certain which process listens on the entry's port: that needs the daemon's PID in `/api/health`
  (a daemon change). T5's check afterwards is what the app can do with today's daemon (§ Known limit).
- Changing how the local daemon reads `{"stopped":false,"error":"still_running"}`.

## Decisions (proposed here)

| # | Decision | Why |
|---|---|---|
| T1 | New `RemoteAction::Stop` and `RemoteAction::Restart`; engine commands `daemon.remote.stop {}` and `daemon.remote.restart {}`, labels "Stop Remote Daemon" and "Restart Remote Daemon", `enabled` from `refusal` like Install and Update | One queue, one busy flag, one gate for every remote action |
| T2 | Stop is offered for `running` and `outdated`; Restart for `running` only. Refusal codes: `stop_not_offered`, `restart_not_offered`; `unsupported` and `not_installed` as today | A running old daemon can be stopped; restarting it starts the same old version, Update is the way forward |
| T3 | New `RemoteState::Stopping` (`{"state":"stopping"}`). An accepted Stop or Restart shows `checking` (like Install and Update: the host is read first). The supervisor reports `stopping` (Stop) or `starting` (Restart) through its `report` callback **only once the host's facts allow the command** | The window leaves on `stopping` (T9): it must not leave for a Stop that will not run |
| T4 | Before either command the supervisor reads the host's facts. Unsupported → `unsupported`. No binary: `failed(foreign_daemon)` when the app saw the daemon up, else `not_installed`. **Restart only:** when the running daemon's version (the health hook) is known and differs from the binary's version in the facts → `failed(foreign_daemon)`. Nothing else runs on the host in these cases and the window stays connected | R6: only the app's binary runs. A Restart of an npm daemon on a host that also has the binary would replace it with another version without a click (D15) and could downgrade it (P11). A version that cannot be read does not turn the Restart away |
| T5 | Stop runs `daemon stop` and parses it as `Command::Stop`, then **asks the entry's port once** (the health hook). The port still answers → `failed(stop_failed)`, whatever the CLI said. Otherwise `{"stopped": …}` → `stopped`, anything else → `failed(bad_output)`. A run failure (no answer from the host) → its `fail_of` reason, the port is not asked. Restart parses as `Command::Restart` and maps like Start (`running`, `not_healthy`, `unprotected_bind`, `config_unreadable`, `bad_output`) | `daemon stop` acts on the PID in the host's folder, not on the port: the port is the only truth about the daemon this entry talks to. `still_running` is caught the same way |
| T6 | When a Stop ends `stopped`, the app forgets that it saw the daemon up (`SshSessions::mark_down(entry)`: `seen.up` cleared, `seen.probed` set to the entry). Any other outcome keeps it | Otherwise the next probe, and an Install, answer `running` from memory |
| T7 | A Restart that ends `running` calls `started` like a Start (the page is told to connect again) | The daemon's socket dropped during the restart; the connection is `closed` with its retry running, so the signal reconnects at once |
| T8 | Workbench: `running` offers [Stop, Restart]; `outdated` offers [Update, Stop, Retry]; `stopping` is "Stopping…" (busy, no actions). `failed(foreign_daemon)`: "This daemon was not started by the app", Retry → refresh. `failed(stop_failed)`: "The daemon is still running", Retry → refresh. Both have a notice (§ Daemons screen). `timeout` reads "The host did not answer in time" | Mirrors the local row; a Stop that failed must not offer a Retry that starts, or say "did not start" |
| T9 | The window reacts as for the local daemon: the current SSH entry entering `stopping` → `leave`; the SSH entry going `starting` / `installing` / `checking` → `running` while the connection is `idle` → `connect` | After a `leave` no resume signal reconnects. `starting` covers Start after a Stop; `checking` is the way back from `stop_failed` (Retry probes, finds the daemon the app saw up, and the window connects again) |
| T10 | `RemoteLimits.stop` = 30 s for `daemon stop` (the CLI waits 15 s for the exit; the login shell and the link take the rest); Restart keeps the `start` limit (90 s) | A hung host must not hold "Stopping…" and the queue for 90 s with the window already left |
| T11 | Stop and Restart ask first, in the workbench, **whenever they are pressed** on the SSH row (that row exists only for the current entry, and the daemon may hold agents whatever the window's connection is). Stop: "Agents running on this daemon will stop." (the local Stop's `STOP_CONFIRM_MESSAGE`); Restart: "Agents running on this daemon will stop while it restarts." No: nothing is asked of the engine and nothing is reported. Yes: the engine command runs as without a question. The question is the page's: the control socket, the CLI and the engine never ask | Both end the agents on the host (they resume at the next prompt). The local Stop asks only when connected to the current entry; here the row is always for the current entry and a window that left after `stop_failed` is still on a daemon that may run agents. The local Restart asks nothing today: left as it is |

### Review findings (2026-12-11) and what changed

1. `daemon stop` ignores the port and its `{"stopped":false}` was read as `stopped`: a daemon running from another
   folder, or one that would not exit, showed "Stopped". → T5's port check, `stop_failed`.
2. The window left at acceptance, before the host was read: on an npm-only host Stop did nothing and disconnected
   the window for good. → T3 (the supervisor reports `stopping`), T4 (the window stays connected).
3. Restart could swap an npm daemon for the app's binary. → T4's version comparison.
4. Failure wording and Retry were start-specific; no limit was named; two acceptance cases were missing. → T8, T10,
   § Acceptance criteria.
5. The spec said "the local Stop asks nothing either". It does: `stopNeedsConfirm` shows "Agents running on this
   daemon will stop." before a local Stop of the current entry while connected (a fixed text, not a count), and the
   local Restart asks nothing. Owner: both SSH actions ask. → T11, § Daemons screen, § Acceptance criteria.

## Public contract

### Engine and control protocol

| Command | Effect |
|---|---|
| `daemon.remote.stop {}` | `{"accepted": true}`; state `checking`, then `stopping` while the host runs `<folder>/bin/current/pi-studio --json -H 127.0.0.1:<daemonPort> daemon stop`. Errors `no_current`, `wrong_kind`, `busy`, `unsupported`, `not_installed`, `stop_not_offered` |
| `daemon.remote.restart {}` | `{"accepted": true}`; state `checking`, then `starting` while the host runs `… daemon restart`. Errors as Stop, with `restart_not_offered` |

Both are added to `shell::daemons::PAGE_COMMANDS` (the page's `engine_command` allow list).

```
RemoteState += stopping
RemoteFailReason += foreign_daemon | stop_failed      // is_install() = false for both
RemoteLimits += stop (30 s)
```

### Workbench host contract (`packages/workbench/src/host/types.ts`)

```ts
RemoteDaemonState: state "stopping" joins the field-less states;
                   failed.reason gains "foreign_daemon" | "stop_failed"
HostDaemons.remote.stop(): Promise<void>      // resolves once accepted
HostDaemons.remote.restart(): Promise<void>
RemoteAction (daemon-presentation.ts): kind += "stop" | "restart"; call += "stop" | "restart"
```

### Daemons screen

| State | Label | Actions | Notice |
|---|---|---|---|
| `running` | Running | Stop, Restart | none |
| `outdated` | as today | Update, Stop, Retry | as today |
| `stopping` | Stopping… | none | none |
| `failed(foreign_daemon)` | This daemon was not started by the app | Retry (refresh) | "Pi Studio only stops and restarts the daemon it installed. Run `pi-studio daemon stop` on the host; this row then offers Start or Install." |
| `failed(stop_failed)` | The daemon is still running | Retry (refresh) | "The daemon on this host still answers after the stop. It may run from another folder or account, or it did not exit: stop it on the host. Retry looks again and reconnects." |
| `failed(timeout)` | The host did not answer in time | Retry (start), as today | as today |

Before Stop and Restart a confirm dialog (`HostDialogs.confirm`) asks the T11 text. The dialog is the host's own, as
for the local Stop and the Remove of an entry; Cancel leaves the row as it was.

### Mockups

Static drawings (fixed colors, `assets/desktop-ssh-daemon-stop-restart/`), made 2026-12-11 after the Daemons screen's
row: name, kind, address, state line, buttons on the right. They show labels, states, buttons and notices, not pixel
layout; the real row uses the ui-library `Button` and the CSS module. The question is the host's native dialog, so its
chrome differs per operating system.

**The question before Stop and Restart (T11).**

![The question before Stop and Restart: the native dialog with OK and Cancel](assets/desktop-ssh-daemon-stop-restart/confirm.svg)

**Stop: running → "Stopping…" (the window leaves) → stopped (Start brings it back).**

![Stop: running, stopping, stopped](assets/desktop-ssh-daemon-stop-restart/stop-flow.svg)

**Restart: running → "Starting…" (the socket drops) → running (the window reconnects by itself).**

![Restart: running, starting, running](assets/desktop-ssh-daemon-stop-restart/restart-flow.svg)

**The cases that do not run or do not work: a daemon the app did not install (A), a stop that did not stop (B), an
old daemon (C).**

![Stop and Restart: the cases that do not run or do not work](assets/desktop-ssh-daemon-stop-restart/failures.svg)

## Behavior

```
carry_out(Stop | Restart, port, seen_up, report):          # engine state: checking
    facts = supported_facts()        → Err(state): return state        (unsupported, failed(exec_failed…))
    if facts.version is none:
        return seen_up ? failed(foreign_daemon) : not_installed
    if Restart:
        running = parse_version(remote_daemon_version())            # None: no hook, no answer, no version
        if running is some and running != facts.version: return failed(foreign_daemon)
        report(starting)
        return daemon_command(folder, port, "restart", Command::Restart, limits.start)   # as Start; no prune
    report(stopping)                                                  # the window leaves now (T9)
    out = run(daemon stop, limits.stop)      → Err(failure): return failed(fail_of(failure))
    if remote_daemon_version() is some: return failed(stop_failed)   # the port still answers
    parse(Command::Stop, out) is Stopped → stopped ; otherwise failed(bad_output)

RemoteOwner.apply(entry, state):
    Stop and state == stopped                                → ssh.mark_down(entry)
    Start | Install | Update | Restart and state == running  → started()
```

The window during a Stop: `stopping` arrives, the window disconnects (manual disconnect: no retry) and shows the
Daemons screen; `stopped` follows. A Start then goes `starting → running` with the connection `idle`: `connect`.

The window during a Restart: its socket drops, the client retries, the host refuses the port for a moment
(`daemon_refused` probes once; the probe is refused `busy` and costs nothing), the Restart ends `running`,
`started` emits the resume signal and the client connects.

The window after `stop_failed`: it has left; Retry probes (`checking`), the app still remembers the daemon up, the
state is `running` and the connection is `idle`: `connect`.

### Known limit

`daemon stop` and `daemon restart` act on the daemon whose PID is in the host's folder
(`${PI_STUDIO_HOME:-$HOME/.pi-studio}` of the login shell), whatever port the entry names. **Closed in sprint 185
(2026-12-11) for daemons that report their PID:** `/api/health` carries `pid`, the facts script reads the folder's
`pi-studio.pid`, and Stop and Restart end `failed(foreign_daemon)` ("This daemon was not started by the app") before any
daemon command when both PIDs are known and differ. Seen live against OpenSSH (`docs/platform-checks.md` § SSH daemon
Stop and Restart, "The known limit"). What remains: a daemon older than this release reports no `pid`, so against it
the old behaviour stays (Stop stops the folder's other daemon and reports `stop_failed`; Restart restarts it and reports
`running`); the app cannot tell beforehand.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| The daemon on the host was started by the npm CLI and the app's binary is installed | Stop works through the shared PID file. Restart: `foreign_daemon` when the versions differ; with the same version it restarts on the app's binary |
| An npm daemon runs and the app's binary is not installed | `failed(foreign_daemon)` with the notice; only the facts script ran; the window stays connected |
| `daemon stop` answers `{"stopped":false}` and the port is silent (nothing was running) | `stopped` |
| `daemon stop` answers anything and the port still answers (another folder, another account, `still_running`) | `failed(stop_failed)`; the app still remembers the daemon up; Retry reconnects |
| `daemon stop` answers `still_running` and the port is silent (the process hangs after closing its socket) | `stopped`: this entry's daemon is not reachable. A later Start may answer `not_healthy` until the process is gone |
| The host does not answer the stop command (SSH lost, 30 s passed) | `failed(exec_failed)` / `failed(timeout)`; the window has left; Retry runs `daemon start`, which finds a daemon that still runs or starts one, and the window connects |
| `daemon restart` with a damaged `config.json` on the host | `failed(config_unreadable)` with the file's path; the old daemon still runs (the CLI checks before stopping) |
| `daemon restart` whose old daemon does not exit | `{"up":false,"error":"still_running"}` → `failed(not_healthy)`, as the local daemon |
| The running daemon's version cannot be read before a Restart | the Restart runs (T4) |
| The user switches entries during a Stop | the outcome is dropped (`apply_remote_outcome` for a non-current entry) |
| Stop while another remote action runs | `busy` |
| A Stop asked from the control socket or the CLI's `run --cmd` | the window reacts the same way (T9 watches the state, not the button) |
| The question is answered no, or the dialog is dismissed | nothing happens: no engine command, no state change, no banner |
| The question is answered yes and the engine refuses (`busy`, `stop_not_offered`…) | the refusal shows as the banner, as for any action. The state may have moved between the click and the answer |
| A probe finds `running` while the user had disconnected by hand | the window connects (T9's `checking` rule). Only a new sight of the daemon probes, so this needs the daemon to have gone and come back |

## Dependencies on other specs

- `features/desktop-ssh-daemon-install.md`: facts, R6, D15, P11, `RemoteState`, the remote supervisor.
- `features/desktop-relay-ssh.md`: the SSH session, `seen_up`, the health read over the session.
- `features/desktop-daemon-registry.md`: the local Stop/Restart this mirrors.

## Acceptance criteria

Proof is on Linux against a real OpenSSH host in a container, in the real webview (`desktop/docs/development.md`
§ The SSH entry in the real webview).

- [x] The current SSH entry's row shows Stop and Restart while its daemon runs; no other entry's row does.
- [x] Stop: the row shows "Stopping…", then "Stopped" with Start and Update; the window is disconnected and stays
      so; `pi-studio daemon status` on the host says not running.
- [x] Pressing Stop or Restart asks first, with the T11 text, while the daemon runs and the window is connected,
      and also after the window left (`stop_failed`, then Retry shows `running`): Cancel changes nothing on the
      host (same PID, same row), OK runs the action.
- [x] After that Stop, `daemon.remote.refresh` and `daemon.remote.install` do not answer `running` (T6).
- [x] Start after a Stop: the daemon runs and the window connects without a reload.
- [x] Restart: the row shows "Starting…", then "Running"; the daemon's PID on the host changed; the window
      reconnects by itself and an open chat keeps its history.
- [x] A host whose daemon was started by the npm CLI with no app binary shows "This daemon was not started by the
      app" after Stop, with the notice; nothing ran on the host but the facts script; **the window is still
      connected**.
- [x] A host with the app's binary and an npm daemon of another version: Restart shows the same failure, the npm
      daemon keeps its PID and the window stays connected; Stop stops it.
- [x] A daemon on the entry's port started with another `PI_STUDIO_HOME`: Stop ends in "The daemon is still
      running"; Retry shows "Running" and the window connects again.
- [x] Restart with a damaged `config.json` on the host shows the config error and the old daemon still answers.
- [x] `daemon.remote.stop` / `.restart` through the control socket behave as the buttons, without the question.
- [x] The host's commands and output appear in no log (log lines name the action and the state only).

## TODO(verify) — answered 2026-12-11 (sprint-183/task-006)

- Transport retry racing `started` during a Restart: seen once in two clean restarts as a 0.25 s "No daemon is running
  on port …" between `running` and `connected`; the connection then opened by itself, one transport, no second
  connection. Harmless.
- 30 s for `daemon stop` over a slow link with a slow login shell: **not tried**. Normal stop 0.3–0.5 s; a frozen
  daemon (`SIGSTOP`) held "Stopping…" 30.4 s and ended `stopped` (the CLI's 15 s wait plus the health read).
- A transfer in flight at a Stop: the engine's transfer goes `waiting` while the daemon is down and restarts from 0
  after Start, then completes (1.5 GiB). The Stop question names agents only, as specified.
- The health read after `daemon stop` returned: the port did not answer after any Stop that ended `stopped`.
