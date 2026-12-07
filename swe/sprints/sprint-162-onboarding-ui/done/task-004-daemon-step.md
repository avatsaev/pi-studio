# Task 004 — The daemon step: four choices, progress, failures

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (onboarding)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-003, sprint-161/task-001, sprint-161/task-005

## Goal
The daemon step offers this machine, SSH, an address and a pairing link; adds and selects the entry without a
reload; follows its state to a connection; on failure shows the reason, Retry and "Choose another", and
removes the failed attempt's entry.

## Context / why
Grill D3, D21, D27, P3, P4, P8, P10; `desktop-onboarding.md` O4, O5, O11, § 4 (daemon cards), § Behavior
(daemon step).

## Scope references
- `swe/features/desktop-onboarding.md` § 4, § Behavior (daemon step), O4, O5, O11
- `packages/workbench/src/features/daemons/DaemonForm.tsx` (props from sprint-161/task-001), `daemon-presentation.ts`, `daemons-screen-actions.ts` (`runLocalAction`, `runRemoteAction`), `daemons-store.ts` (`connectCurrent`), `use-daemons.ts`
- `packages/workbench/src/host/types.ts` (`HostDaemons`, `HostOnboarding`)
- `packages/workbench/src/stores/` connection store (status, last error)
- Create `packages/workbench/src/features/onboarding/DaemonStep.tsx`

## What to build
- Cards per § 4; "This machine" disabled with its reason when `localDownloadBytes` is absent (P8), its text naming the download size.
- This machine: `onboarding.select("local")`, then `connectCurrent()`; if `autoStartLocalDaemon` is off, `daemons.local.start()` first.
- Address, link, SSH: `DaemonForm` with the kind fixed; on save `setAttempt(entry.id)`, `select(entry.id)`, `connectCurrent()`; SSH auto-actions from task-001's rule through `daemons.remote.*`.
- Progress with the Daemons screen's texts; on `failed` the reason, Retry (task-001's action) and "Choose another" (remove the attempt entry, `setAttempt(null)`, back to the cards). Nothing to go back to while waiting (D27).
- On `open` for the chosen entry: `setAttempt(null)` and hand the result to the flow.

## Acceptance criteria
- [ ] Linux, new folder: each of the four choices ends connected without the Daemons dialog (an SSH host with no daemon is installed; a stand-in or real direct daemon; a pairing link from `pi-studio daemon pair` on a scratch daemon with a relay).
- [ ] A wrong password, a bad link, an unreachable SSH host and a blocked download each show their reason; "Choose another" leaves no attempt entry in `daemons.json`.
- [ ] `ui.inspect` shows `onboarding.attempt` set during an attempt and cleared after connecting.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/features/daemons`
- `npm run typecheck && npm run lint`
- Manual in the desktop app as above; scratch daemons and `PI_STUDIO_HOME`, never the owner's daemon.

## Notes
TODO(verify) O11: whether a direct or relay connection reports a failure code to the page or only keeps
reconnecting. If only the latter, the 15 s limit is the failure and the reason is "No answer from
<address>"; record what was found in the summary.

## Findings from earlier tasks (orchestrator, 2026-11-30)
- 162/t001 (`onboarding-flow.ts`): `daemonOutcome` takes `dialElapsedMs`; address/link fail at `DIAL_LIMIT_MS` (15 s) without `open` or at once on a coded `TransportFailure`. The connection store gives only `error: string` plus `errorReason` (relay); direct failures (wrong password, certificate) have no code: map the message to a code with `shortConnectionReason`-style matching, or leave it to the 15 s limit. Local and SSH have no page-side limit once `running`: **apply the same `DIAL_LIMIT_MS` from the moment the local or SSH state is `running` without a connection `open`** (extend `daemonOutcome` and its tests), so "Choose another" cannot be missing forever.
- `daemonAutoAction` is pure: run its action once per `run` and state. SSH `unknown`: call `remote.refresh` once.
- 161/t003 (shell): with a forced run on a folder whose stored stage is `done`, `onboarding_attempt` is a no-op `ok` and `onboarding_select` uses `daemon.switch` (the engine refuses both when `done`).
- 161/t004 (app): while the stage is `new` the launch probe is skipped, so the local daemon state stays `checking` and nothing probes after `finish`. **"This machine" must therefore always start the local daemon itself (`daemons.local.start()`, or `refresh` then connect), not only when `autoStartLocalDaemon` is off**; otherwise `resolveCurrent` waits in `checking` forever.
