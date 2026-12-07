# Task 004 — The daemon step — Summary

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Completed:** 2026-11-30
- **Status:** done (code and unit tests; the live criteria are carried into 163/t002)

## What was implemented
- `DaemonStep`: four radio cards (`data-onboarding-choice="local|ssh|direct|relay"`; "This machine" carries `disabled` and `aria-disabled="true"` when `localDownloadBytes` is absent), then the chosen kind's `DaemonForm`, then progress with the Daemons screen's texts. A failure shows its reason with Retry and "Choose another"; there is no Back once a choice is submitted (D27).
- `useDaemonFollower` (mounted by `Onboarding` for the whole run, because the existing stage connects while the welcome screens are read): dispatches `stateChanged` from the registry snapshot, the connection store and a clock; runs `daemonAutoAction` once per run and state (`autoActionKey` + ledger); ignores a failure the daemon's state still showed from before the run; on `open` with `server_info` calls `setAttempt(null)` and `finishHost()` and dispatches the connected outcome.
- Findings from earlier tasks, applied: `DIAL_LIMIT_MS` (15 s) also from the moment local or SSH is `running` without `open` ("The daemon is running but did not answer in time.", Retry = connect); "This machine" always runs `select("local")`, `submitted`, `daemons.local.start()`; SSH `unknown` → one `remote.refresh`.
- Actions (`use-daemon-step.ts`): `submitLocal` (double-Enter guard), `submitAttempt` (`setAttempt`, `select`, `submitted`, then `connectCurrent` for address and link; SSH is driven by the follower), `retryDaemon`, `chooseAnotherDaemon` (disconnect, remove the entry, clear the attempt, back to the cards; if removal fails the attempt stays recorded so the app removes it at next start), `runDaemonAction`. A `select`/`setAttempt` failure ends in a failed outcome with no Retry and the attempt id kept.
- Transport failures: any connection-store `error` while the status is not `idle` fails the step at once; relay uses the SDK's `errorReason`; direct failures are matched with `shortConnectionReason` to `auth_failed`, `certificate_rejected`, `host_not_allowed` with onboarding wording; any other message is shown as written with code `unexpected`.

## Files created / changed
`packages/workbench/src/features/onboarding/{onboarding-flow.ts,onboarding-flow.test.ts,daemon-step.ts,daemon-step.test.ts (20),use-daemon-step.ts,use-daemon-step.test.ts (14),DaemonStep.tsx,DaemonStep.module.css,onboarding-steps.tsx,Onboarding.tsx}`; `features/daemons/DaemonForm.tsx` (optional `formId`: no heading, no action row, hidden submit; the dialog is unchanged); `packages/workbench/AGENTS.md`.

## How it satisfies the scope
`Onboarding.tsx` and `DaemonForm.tsx` were touched minimally, for the reasons above. No `connectCurrent` at SSH submit (the spec's pseudo-code has it): `resolveCurrent` would likely reject `not_installed`/`outdated` and override the follower's install/update; the follower connects once the host's daemon is `running` and idle. O11 (from the code): the connection store sets `error` only when `connect()` rejects and does not reconnect before the first `open`, so a direct failure is a message without a code (mapped as above); the 15 s limit covers a connection that stays `connecting`.

## Build & test results
Agent: `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/features/daemons packages/workbench/src/shell` 18 files / 413 passed; `npx tsc -b packages/workbench` clean; oxlint clean.
Wave 7 gate (orchestrator): `npm run build` 0, `typecheck` 0, `lint` 0, `npm test` 362 files / 5383 passed; desktop app frontend `npm run check`, `npm test` (30 files / 410), `npm run build` ok.

## Acceptance criteria
- [x] Pure decisions tested; actions tested against `createTestDaemons`
- [ ] (live) each of the four choices ends connected without the Daemons dialog; failures show their reason and "Choose another" leaves no attempt entry; `ui.inspect.onboarding.attempt` set during an attempt and cleared after connecting: carried into 163/t002

## Follow-ups / TODO(verify)
Live: `select` right after "Choose another" may be refused `busy` while the closed socket drains (the step would show a failed outcome with only "Choose another"); `local.start()` on an already-running daemon is assumed adopted.
