# Task 001 — The science step in the flow model, and the summary's rows

- **Sprint:** sprints/sprint-164-science-work-step
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (features/onboarding, pure TypeScript)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** —

## Goal
`onboardingReducer` knows a `science` step between the provider step and the summary, entered and left by
the spec's rules, and the summary's pure helper produces the "Kind of work" and "Machine setup" rows.

## Context / why
Grill D28, D31, D32; `swe/features/desktop-onboarding.md` § Addition 2026-12-06, S1–S4, S6, S8.

## Scope references
- `swe/features/desktop-onboarding.md` § Addition 2026-12-06 (S1, S2, S3, S4, S6, S8)
- `packages/workbench/src/features/onboarding/onboarding-flow.ts` (`OnboardingStep`, `OnboardingState`, `onContinue`, `providersChecked`)
- `packages/workbench/src/features/onboarding/summary-step.ts` (+ test)
- `packages/workbench/src/features/extensions/extensions-presentation.ts` (`packState`)

## What to build
- `OnboardingStep` gains `"science"`. State gains `science: { eligible: boolean; outcome: ScienceOutcome | null }` or equivalent; `ScienceOutcome = "answered" | "dismissed" | "unavailable" | "failed"`.
- Eligibility (S2) is an input, not computed in the reducer: an event (e.g. `scienceEligibility { eligible }`) set by the step's host code; leaving the provider step (`continue` from the list, or `providersChecked { show: false }`) goes to `science` when eligible, else `summary`.
- In `science`: `continue`, `back`, `skipIntro`, `finish` do nothing (D32); event `scienceEnded { outcome }` stores the outcome and moves to `summary`.
- A pure `scienceWait(packInstall) → "installing" | "ready" | "failed"` from the pack store's `{inFlight, response}` via `packState` (S3, S4).
- `summary-step.ts`: rows for "Kind of work" and "Machine setup" per S8 (Scientist only; none for Coding).
- Tests for each transition and each row.

## Acceptance criteria
- [ ] The reducer enters `science` only when eligible, ignores continue/back/skip/finish there, and leaves only on `scienceEnded`.
- [ ] `scienceWait` maps in flight, installed, failed, rejected.
- [ ] The summary rows match S8 for the four outcomes and for Coding.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`
- `npx tsc -b packages/workbench`
