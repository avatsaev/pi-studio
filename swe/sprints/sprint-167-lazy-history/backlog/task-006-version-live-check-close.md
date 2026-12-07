# Task 006 — Version floor, live check with measurements, documents, spec close

- **Sprint:** sprints/sprint-167-lazy-history
- **Status:** backlog
- **Type:** test
- **Area:** versions, packages/*, desktop, docs
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-005

## Goal
The three optimisations are measured together on a real Pi against the planning numbers, the desktop app
asks for a daemon that has them, and the spec is closed.

## Context / why
The audit's claims were numbers; the close repeats them. The workbench now needs `hasHistory`, so the
app's minimum daemon version rises again (release rule: `MIN_CLI_VERSION` above the floor needs the floor
raised in the same pull request).

## Scope references
- `swe/features/daemon-performance.md` § Measurements, § Acceptance criteria Part C, § TODO(verify)
- `scripts/set-version.mjs`, `desktop/crates/shell/src/cli_answers.rs` (`MIN_CLI_VERSION`)
- `swe/av-swe.config.json` `gateNotes.liveChecks`
- Documents: root `AGENTS.md` (§ Protocol overview, § Persistence layout if touched), `README.md`,
  `packages/server/AGENTS.md`, `packages/workbench/AGENTS.md` and `README.md`,
  `packages/client/AGENTS.md`, `packages/protocol/AGENTS.md`, `swe/features/timeline-streaming.md`
  (§ Client sync planning, § Server), `swe/features/agent-todos.md`,
  `swe/architecture/single-binary-daemon.md` (the worker entry), `swe/MAIN-SCOPE.md` (status)

## What to build
- Version: X as in sprint-166/task-007; `npm run version:set -- X`; `MIN_CLI_VERSION = X`.
- A live run on a throwaway `PI_STUDIO_HOME` and Pi home, another port than the owner's daemon, real
  bundled Pi, only the `litellm` API key copied, with at least five agents, one of them built up to a
  session file of 5 MB or more:
  1. Baseline on the commit before sprint 165, then the sprint's tree. At connect: requests sent, bytes
     received, time until the sidebar is complete.
  2. Opening the large conversation: items loaded, time to first paint; scrolling to its first message.
  3. Daemon event-loop delay (`monitorEventLoopDelay` through a debug hook or `--inspect`) while that
     conversation is opened after a daemon restart, and at the end of a turn on it (the todo read).
  4. Daemon resident memory with all five conversations opened once, then 10 idle minutes after the tabs
     closed and the Pi processes were closed (with sprint 165's period shortened): timelines evicted.
  5. A reconnect (socket dropped and reopened): requests sent and bytes received.
  6. The single binary: the same open of the large conversation.
  7. The desktop app on Linux (`cargo xtask ci`, then the window): restore, open a tab, scroll up.
  8. `web-client` in the browser looks unchanged apart from the loading row.
- Dated results in `packages/server/docs/` (`lazy-history-live-results.md`), with the planning numbers
  beside the new ones.
- The documents listed above; the spec's Part C criteria ticked, every TODO(verify) answered or carried
  to `PLAN.md`'s open questions, the status line and the `MAIN-SCOPE.md` row set to built.

## Out of scope
macOS and Windows runs (state them as not run). New optimisations found on the way: record them.

## Acceptance criteria
- [ ] The results file holds steps 1–8 with numbers and the baseline.
- [ ] The eight lockstep `package.json` files, internal ranges, generated version files and the lock hold
      X; `boot.app.minDaemonVersion` is X.
- [ ] No document describes a whole-history fetch at connect or a synchronous session-file read as
      current behaviour.
- [ ] The spec's status line says built, with what was and was not checked live.

## Test / verification plan
- Sprint gate: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`;
  `node --test 'scripts/release/*-test.mjs'`; `cd desktop && cargo fmt --all && cargo xtask ci`.
- The live run above (orchestrator, after the gate).

## Notes
Never restart or query the owner's daemon. If a measured number is worse than the planning number, say so
in the results and in the final summary; do not adjust the criterion.
