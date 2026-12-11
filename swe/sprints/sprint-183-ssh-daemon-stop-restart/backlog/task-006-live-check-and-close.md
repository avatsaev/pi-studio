# Task 006 — Live check against a real OpenSSH host; gates; spec close

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** test
- **Area:** desktop (real webview), swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-005

## Goal
Every acceptance criterion of the spec is seen in the real webview against a real OpenSSH host, and the full
gates are green.

## Context / why
The page's reaction (leave, reconnect after Restart, connect after Start from `idle`) depends on timing between the
transport's retries, the probe and the resume signal; unit tests cannot show it.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Acceptance criteria, § TODO(verify)
- `desktop/docs/development.md` § The SSH entry in the real webview, § Milestone 6 in the real webview (container
  hosts, finding the row's buttons)
- `desktop/docs/platform-checks.md` (where results are recorded)

## What to build
- Run the recipe with a throwaway config dir and a container host (never the owner's daemon or home): install the
  binary on the host, then each acceptance row: Stop, Start after Stop, Restart (PID before/after, an open chat keeps
  its history), an npm-started daemon with no app binary (`foreign_daemon`), Restart with a damaged `config.json`,
  the two commands through the control socket, and `grep` of the app's log for host output.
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
