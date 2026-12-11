# Task 003 — Workbench: Stop and Restart on the SSH row; the window follows the stop

- **Sprint:** sprints/sprint-183-ssh-daemon-stop-restart
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (host contract, features/daemons, features/onboarding)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
The current SSH entry's row on the Daemons screen shows Stop and Restart while its daemon runs, and the window
disconnects on a stop and connects again when the daemon comes back.

## Context / why
T8 and T9. The contract (`stopping`, `foreign_daemon`, `remote.stop()`, `remote.restart()`) is fixed by the spec, so
this task does not wait for the Rust side.

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T8, T9, § Public contract (Workbench host contract)
- `packages/workbench/src/host/types.ts` (`RemoteDaemonState` ~97, `HostDaemons.remote` ~278)
- `packages/workbench/src/features/daemons/daemon-presentation.ts` (`RemoteAction`, `REMOTE_*` constants,
  `REMOTE_FAILED_LABELS`, `remoteStateView`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemons-screen-view.ts` (`remoteNotice`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemon-lifecycle.ts` (`lifecycleReactions`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemons-screen-actions.ts` (`runRemoteAction`) + `.test.ts`
- `packages/workbench/src/features/onboarding/onboarding-flow.ts` (`remoteOutcome`, the `ssh` switch ~502) — check
  only; `stopping` falls into the existing defaults
- Any in-repo fake `HostDaemons` (grep `remote: {` in workbench tests and `packages/web-client`) gains the two members

## What to build
- Types: `"stopping"` in the field-less `RemoteDaemonState` states; `"foreign_daemon"` in `failed.reason`;
  `HostDaemons.remote.stop()` and `.restart()` (doc: resolve once accepted; reject `busy`, `wrong_kind`,
  `stop_not_offered` / `restart_not_offered`). Add the two refusal codes to `DaemonErrorCode` and its views if
  `runRemoteAction` maps them.
- Presentation: `REMOTE_STOP`, `REMOTE_RESTART`; `running` → [Stop, Restart]; `outdated` → [Update, Stop, Retry];
  `stopping` → "Stopping…", busy, no actions; `foreign_daemon` label "This daemon was not started by the app",
  Retry → `refresh`; `remoteNotice(failed foreign_daemon)` → "Pi Studio runs only the daemon it installed on this
  host. Run `pi-studio daemon stop` on the host, or Install after it stops."
- Lifecycle: current kind `ssh` and `prev.remote !== "stopping" && next.remote === "stopping"` → `leave`;
  current kind `ssh`, `prev.remote` in {`starting`, `installing`, `checking`} and `next.remote === "running"` and
  `next.status === "idle"` → `connect`.
- `packages/workbench/AGENTS.md` (Daemons screen / lifecycle lines).

## Out of scope
- The desktop host's implementation of the contract (task-004).

## Acceptance criteria
- [ ] `remoteStateView` tests: `running`, `outdated`, `stopping`, `failed(foreign_daemon)` give the actions and labels
      above; every other state unchanged.
- [ ] `lifecycleReactions` tests: SSH `running → stopping` gives `leave`; local unchanged; SSH `starting → running`
      while `idle` gives `connect`, while `open` gives nothing; a non-current SSH change gives nothing.
- [ ] `runRemoteAction(daemons, "stop" | "restart")` calls the host member and maps a rejection to its failure.
- [ ] The Daemons screen renders the two buttons (component compiles against the new `call` union).

## Test / verification plan
- `npx vitest run packages/workbench/src/features/daemons packages/workbench/src/features/onboarding`
- `npm run build:workbench` (or `npx tsc -b packages/workbench`); scoped `npx oxfmt` and `npx oxlint` on changed files.
