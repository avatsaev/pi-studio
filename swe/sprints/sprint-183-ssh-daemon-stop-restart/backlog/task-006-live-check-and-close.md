# Task 006 — Live check against a real OpenSSH host; gates; spec close

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** test
- **Area:** desktop (real webview), swe
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-005

## Goal
Every acceptance criterion of the spec is seen in the real webview against a real OpenSSH host, and the full
gates are green.

## Context / why
The page's reaction (leave, reconnect after Restart, connect after Start or Retry from `idle`) depends on timing
between the transport's retries, the probe and the resume signal; unit tests cannot show it. The port check after a
Stop and the version comparison before a Restart are only as good as what a real host answers.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Acceptance criteria, § Known limit, § TODO(verify)
- `desktop/docs/development.md` § The SSH entry in the real webview, § Milestone 6 in the real webview (container
  hosts, finding the row's buttons)
- `desktop/docs/platform-checks.md` (where results are recorded)

## What to build
- Run the recipe with a throwaway config dir and container hosts (never the owner's daemon or home). Rows:
  1. Install the binary, then Stop: "Stopping…", "Stopped", window disconnected, the host's status says down.
  2. After it: `daemon.remote.refresh` and `.install` do not answer `running`.
  3. Start after the Stop: the window connects without a reload.
  4. Restart: PID before and after, the window reconnects, an open chat keeps its history; time taken.
  5. A host with only an npm daemon: Stop → "This daemon was not started by the app"; the window is still
     connected; the host ran nothing but the facts script.
  6. A host with the app's binary and an npm daemon of another version: Restart → the same failure, the PID is
     unchanged; Stop stops it.
  7. A daemon on the entry's port started with another `PI_STUDIO_HOME` and none in the default folder: Stop →
     "The daemon is still running"; Retry → "Running" and the window connects.
  8. Restart with a damaged `config.json`: the config error, the old daemon still answers.
  9. `daemon.remote.stop` / `.restart` through the control socket: they run without a question.
  10. `grep` of the app's log for the host's commands and output: none.
  11. The question: Stop and Restart each ask with their text; Cancel leaves the PID and the row as they were; it
      is asked again after the window left (row 7, once Retry shows "Running").
- Also look at, and record as seen or not seen: the known limit (row 7 with a second daemon in the default folder),
  a transfer in flight during a Stop, how long `daemon stop` takes against the 30 s limit.
- Record a section "SSH daemon Stop and Restart (Linux, <date>, sprint-183/task-006)" in
  `desktop/docs/platform-checks.md` with what was seen and timings.
- Close the spec: status line, tick criteria, answer or carry TODO(verify); `swe/MAIN-SCOPE.md` row; `swe/sprints/PLAN.md`
  coverage row and open question.

## Acceptance criteria
- [ ] Each § Acceptance criterion seen, or marked not seen with the reason.
- [ ] Full gates once: `npm run build`, `npm run typecheck`, `npm run lint`, `npm run fmt:check`, `npm test`,
      `cd desktop && cargo fmt --all --check && cargo xtask ci`.

## Test / verification plan
- The recipe above; gates as listed.

## Notes
- Do not export `HOME` or `PI_STUDIO_HOME` in a persistent shell; set them per command.
- macOS and Windows hosts are not run (same as milestone 6); say so in the results.
