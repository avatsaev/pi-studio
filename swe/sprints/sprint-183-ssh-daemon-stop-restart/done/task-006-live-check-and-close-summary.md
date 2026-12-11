# Task 006 — Live check against a real OpenSSH host; gates; spec close — Summary

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
No code changed: the live check found no bug. The recipe ran against a real OpenSSH host in a `pi-desktop-xvfb`
container, with the debug app built from the working tree and a throwaway config dir. The real webview was driven
through WebDriver and the control socket; the native GTK question was pressed with `xdotool`. Host users `u1`–`u4`
carried stand-in binaries or npm daemons, `u5` the app's real installed binary. An `sshd` `ForceCommand` logged every
command the app ran on the host.

## Files created / changed
| File | Change |
|------|--------|
| `desktop/docs/platform-checks.md` | new section "SSH daemon Stop and Restart (Linux, 2026-12-11, sprint-183/task-006)" |
| `swe/features/desktop-ssh-daemon-stop-restart.md` | status line, 12 criteria ticked, TODO(verify) answered |

## How it satisfies the scope
| # | Result | Timing |
|---|---|---|
| 1 | "Stopping…" → "Stopped", window left, host `daemon status` says down (`u5` real binary and `u1`); only the current entry's row has the buttons | 0.33–0.5 s |
| 2 | After the Stop, `refresh` answered `stopped`; `install` ran `daemon start` (new PID) and the window connected | 0.9 s |
| 3 | Start connected the window without a reload (`performance.timeOrigin` unchanged) | 0.9 s |
| 4 | Restart: new PID, the window reconnected, the open chat kept its history | 1.0 s |
| 5 | npm-only host: `foreign_daemon`, window still connected, host ran only the facts script | — |
| 6 | Binary 0.3.21 vs npm daemon 0.3.22: Restart `foreign_daemon`, PID unchanged; Stop stopped it | 0.5 s |
| 7 | Daemon on the port from another folder: `stop_failed`; Retry → "Running", window connected | 0.07 s |
| 8 | Damaged `config.json`: config error with path, old daemon still answers | — |
| 9 | `daemon.remote.stop` / `.restart` over the control socket run without a question | — |
| 10 | App log (85 lines): no host command or output | — |
| 11 | Each question shows its text; Cancel changes nothing; asked again after the window left | — |

Also seen: the known limit (a second daemon in the default folder is the one stopped; row says still running); a
1.5 GiB upload waits through a Stop and completes after Start (restarts from 0); a `SIGSTOP`-frozen daemon showed
"Stopping…" for 30.4 s and ended `stopped`; one of two restarts showed "No daemon is running" for 0.25 s before
connecting. Not run: macOS and Windows hosts, a slow link, a jump host.

## Build & test results
```
$ npm run build            -> success
$ npm run typecheck        -> success
$ npm run lint             -> 0 errors (pre-existing warnings only)
$ npm run fmt:check        -> all files formatted
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed
```
(Final run after both sprints' last changes; see the sprint-184 task-007 summary for the same block.)

## Follow-ups
- The pinned daemon in `desktop/daemon-pin.json` (0.0.131) is below the app's minimum (0.0.143), so a fresh install
  from the pin lands as `outdated`; pre-existing, outside this sprint.
