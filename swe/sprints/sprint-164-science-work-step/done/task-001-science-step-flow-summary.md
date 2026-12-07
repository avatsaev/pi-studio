# Task 001 — The science step in the flow model, and the summary's rows — Summary

- **Sprint:** sprints/sprint-164-science-work-step
- **Completed:** 2026-12-06
- **Status:** done

## What was implemented
`onboarding-flow.ts`: step `science` between provider and summary; `ScienceOutcome`; `OnboardingState.science {eligible, outcome}`; events `scienceEligibility` and `scienceEnded`; leaving the provider step (continue, or `providersChecked {show:false}`) goes to `science` iff eligible; in `science` continue/back/skipIntro/finish/providersChecked do nothing and `canGoBack` is false; `scienceEnded` is honoured only there. `summary-step.ts`: `scienceWait(request)`, the S8 rows ("Kind of work", "Machine setup"), `SummaryInput.science`.

## Files created / changed
`packages/workbench/src/features/onboarding/{onboarding-flow.ts,onboarding-flow.test.ts,summary-step.ts,summary-step.test.ts}`, `packages/workbench/AGENTS.md`.

## How it satisfies the scope
`scienceWait` lives in `summary-step.ts` (which owns `PackRequestView`), to avoid an import cycle. It returns `failed` for every state with nothing left to run (failed, rejected, not selected, pending with automatic install off, `ok:false`). With `science: null` the "Kind of work" row reads "Not chosen" and there is no "Machine setup" row.

## Build & test results
Agent: `npx vitest run packages/workbench/src/features/onboarding` 11 files / 226 passed; oxfmt, oxlint clean.
Wave gate (orchestrator, combined tree, 2026-12-06): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` clean; `npm test` 372 files / 5496 tests passed; desktop app frontend `npm run check`, `npm test` (30 files / 411) and `npm run build` ok; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps passed; `oxfmt --check` on the changed files clean.

## Acceptance criteria
- [x] The reducer enters `science` only when eligible, ignores continue/back/skip/finish there, leaves only on `scienceEnded`
- [x] `scienceWait` maps in flight, installed, failed, rejected
- [x] The summary rows match S8 for the four outcomes and for Coding

## Follow-ups / TODO(verify)
Eligibility must reach the reducer before the provider step is left (done in task 004).
