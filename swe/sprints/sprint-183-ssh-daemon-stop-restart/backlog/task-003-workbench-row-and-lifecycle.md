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
Both buttons ask first: they end the agents running on the host.

## Context / why
T8, T9 and T11. The contract (`stopping`, `foreign_daemon`, `stop_failed`, `remote.stop()`, `remote.restart()`) is fixed
by the spec, so this task does not wait for the Rust side.

`leave` is the store's manual disconnect, after which no resume signal reconnects
(`lib/connection/resume-action.ts`: `managerActive` false → `none`). So the lifecycle itself must connect when the
daemon is back: after a Start (`starting → running`) and after Retry on `stop_failed` (`checking → running`).

## Scope references
- `swe/features/desktop-ssh-daemon-stop-restart.md` § Decisions T8, T9, T11, § Public contract (Workbench host contract,
  Daemons screen)
- `packages/workbench/src/host/types.ts` (`RemoteDaemonState` ~97, `DaemonErrorCode` ~165, `HostDaemons.remote` ~278)
- `packages/workbench/src/features/daemons/daemon-presentation.ts` (`RemoteAction`, `REMOTE_*` constants,
  `REMOTE_FAILED_LABELS`, `remoteStateView`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemons-screen-view.ts` (`remoteNotice`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemon-lifecycle.ts` (`lifecycleReactions`) + `.test.ts`
- `packages/workbench/src/features/daemons/daemons-screen-actions.ts` (`runRemoteAction`; the local pattern:
  `STOP_CONFIRM_MESSAGE`, `stopNeedsConfirm`, `runLocalActionAsking`) + `.test.ts`
- `packages/workbench/src/features/daemons/DaemonsScreen.tsx` (`onRemoteAction` ~182 calls `runRemoteAction` directly)
- `packages/workbench/src/features/onboarding/onboarding-flow.ts` (`DaemonAction` ~78, `remoteOutcome` ~418, the
  `ssh` switch ~502) + `.test.ts`
- Any in-repo fake `HostDaemons` (grep `remote: {` in workbench tests and `packages/web-client`) gains the two members

## What to build
- Types: `"stopping"` in the field-less `RemoteDaemonState` states; `"foreign_daemon"` and `"stop_failed"` in
  `failed.reason`; `HostDaemons.remote.stop()` and `.restart()` (doc: resolve once accepted; reject `busy`,
  `wrong_kind`, `stop_not_offered` / `restart_not_offered`). The two refusal codes join `DaemonErrorCode` with a
  view each.
- Presentation: `REMOTE_STOP`, `REMOTE_RESTART`; `running` → [Stop, Restart]; `outdated` → [Update, Stop, Retry];
  `stopping` → "Stopping…", busy, no actions; `foreign_daemon` → "This daemon was not started by the app" and
  `stop_failed` → "The daemon is still running", both with Retry → `refresh` (not `start`); `timeout` →
  "The host did not answer in time". `remoteNotice` for the two reasons: the texts of the spec's § Daemons screen.
- Lifecycle: current kind `ssh` and `prev.remote !== "stopping" && next.remote === "stopping"` → `leave`;
  current kind `ssh`, `prev.remote` in {`starting`, `installing`, `checking`} and `next.remote === "running"` and
  `next.status === "idle"` → `connect`. A comment says what `checking` is for (the way back from `stop_failed`).
- The question (T11): `remoteNeedsConfirm(call)` is true for `stop` and `restart`, whatever the connection's status;
  `remoteConfirmMessage(call)` gives `STOP_CONFIRM_MESSAGE` for Stop and "Agents running on this daemon will stop
  while it restarts." for Restart; `runRemoteActionAsking(daemons, dialogs, call)` asks through `HostDialogs.confirm`
  and, on no, calls nothing and reports nothing (as `runLocalActionAsking`). `DaemonsScreen.tsx` uses it for the SSH
  row. The local Stop's rule and the local Restart are not changed.
- Onboarding: `remoteOutcome` builds a `DaemonAction` from `view.actions[0]?.call`, whose type now includes `stop` and
  `restart`. Onboarding never runs those: narrow there (a failed state's first action is a retry) so `DaemonAction`'s
  remote `call` stays `start | refresh | install | update`. `stopping` falls into the existing `waiting(view.label)`.
- `packages/workbench/AGENTS.md` (Daemons screen / lifecycle lines).

## Out of scope
- The desktop host's implementation of the contract (task-004).

## Acceptance criteria
- [ ] `remoteStateView` tests: `running`, `outdated`, `stopping`, `failed(foreign_daemon)`, `failed(stop_failed)` and
      `failed(timeout)` give the actions and labels above; every other state unchanged.
- [ ] `remoteNotice` tests for the two new reasons.
- [ ] `lifecycleReactions` tests: SSH `checking → stopping` gives `leave`; SSH `running → checking` gives nothing
      (the window stays for a Stop that is still being checked); SSH `checking → failed` gives no `leave`; local
      unchanged; SSH `starting → running` and `checking → running` while `idle` give `connect`, while `open` nothing.
- [ ] `runRemoteActionAsking`: `stop` and `restart` ask with their text; a yes calls the host member and maps a
      rejection to its failure; a no calls no host member and answers `null`; `start`, `refresh`, `install` and
      `update` never ask.
- [ ] Onboarding tests still pass; a failed `foreign_daemon` / `stop_failed` there offers Retry → refresh.
- [ ] The Daemons screen renders the two buttons (component compiles against the new `call` union).

## Test / verification plan
- `npx vitest run packages/workbench/src/features/daemons packages/workbench/src/features/onboarding packages/workbench/src/features/connection`
- `npm run build:workbench` (or `npx tsc -b packages/workbench`); scoped `npx oxfmt` and `npx oxlint` on changed files.
