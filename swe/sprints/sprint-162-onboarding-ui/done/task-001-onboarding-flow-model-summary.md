# Task 001 — The onboarding flow as pure TypeScript — Summary

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`features/onboarding/onboarding-flow.ts`: reducer over `welcome-1..5 | persona | daemon | provider | summary` (events continue, back, skipIntro, choosePersona, chooseKind, submitted, stateChanged, providersChecked, retry, chooseAnother, finish; `exit: null|"finished"|"handover"`), selectors `canChooseAnother`, `attemptToRemove`, `retryAction`, `canGoBack`; `daemonOutcome` (`waiting|failed{reason,detail?,retry}|connected`, `dialElapsedMs`, `DIAL_LIMIT_MS` 15 s, `mode: chosen|existing`), `rejectedOutcome`, `daemonAutoAction`, `shouldShowProviderStep`, `personaPlan`, `packSelectionWith`.

## Files created / changed
| File | Change |
|---|---|
| `packages/workbench/src/features/onboarding/onboarding-flow.ts` | new |
| `packages/workbench/src/features/onboarding/onboarding-flow.test.ts` | new, 96 tests |
| `packages/workbench/AGENTS.md` | `onboarding/` layout entry |

## How it satisfies the scope
Existing stage: no daemon choice but a waiting `daemon` step between persona and provider; the state starts `connecting` so the page dials while the welcome screens are read; a connection that opens early waits for the persona to continue; a failed daemon hands over (D26); "Choose another" is never offered. Provider rule: empty provider list also skips the step. Open point recorded in 162/t004 notes: local/SSH have no page-side limit once `running`.

## Build & test results
`npx vitest run packages/workbench/src/features/onboarding`: 96 passed; `npx tsc -b packages/workbench` ok; oxlint, oxfmt clean; test file typechecked once with a temporary tsconfig (deleted).

## Acceptance criteria
- [x] Tests for each transition, both stages, D26, each kind's failure and time limit, no "Choose another" while waiting, each SSH auto-action, provider rule over `true`/`false`/`"unknown"`/no capability

## Follow-ups / TODO(verify)
Transport codes: the connection store has `error: string` and `errorReason` (relay) only; direct failures are uncoded (162/t004 notes). `daemonAutoAction` must run once per state. SSH `unknown` needs one `remote.refresh`.

## Wave gate
Wave 2 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 354 files / 5245 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
