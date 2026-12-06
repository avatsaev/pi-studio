# Task 004 — The science step's screen and the summary's rows — Summary

- **Sprint:** sprints/sprint-164-science-work-step
- **Completed:** 2026-12-06
- **Status:** done (the live criteria are task 005's)

## What was implemented
`ScienceStep` (registered in `STEP_COMPONENTS`): while `scienceWait` is `installing` a spinner and "Installing science tools…" with no buttons; `failed` ends the step as `unavailable`; `ready` starts the runner once and shows the current pending dialog as an `AskCard` ("Question in MolAgent"), one at a time; the runner's end dispatches `scienceEnded`. Pure `scienceEligible`, `scienceEligibilityToSend`, `scienceStepPlan` in `science-step.ts`; hook `useScienceEligibility` (`useLayoutEffect`, so the answer is in the flow before `ProviderStep`'s effect can leave it) mounted by `Onboarding`. `StepFrame.primary` is optional: no primary, no back and no actions means no footer and Enter does nothing. `SummaryStep` passes `science`. **Deadlock fixed:** `persona-apply.ts` `AFTER_PERSONA` now lists `science` (otherwise the install the step waits for never starts). `begin` resets the science store.

## Files created / changed
`packages/workbench/src/features/onboarding/{science-step.ts,science-step.test.ts,ScienceStep.tsx,ScienceStep.module.css,use-science-eligibility.ts,onboarding-steps.tsx,StepFrame.tsx,SummaryStep.tsx,Onboarding.tsx,onboarding-store.ts,persona-apply.ts,persona-apply.test.ts}`, `packages/workbench/AGENTS.md`.

## How it satisfies the scope
Eligibility is only sent on the `daemon` and `provider` steps, so a connection that drops during the science step does not end it (S9). The progress indicator is the library `Spinner` (the ui-library has no progress bar). Status texts other than the install text ("Starting MolAgent…", "Waiting for MolAgent…", "Finishing…") are the agent's. The agent ran `oxfmt` over the whole onboarding folder (46 files) instead of only its own.

## Build & test results
Agent: vitest (onboarding, agent-ui, shell, design tokens) 29 files / 435 passed; `npx tsc -b packages/workbench` and the desktop `npm run check` clean; oxlint/oxfmt clean.
Wave gate (orchestrator, combined tree, 2026-12-06): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` clean; `npm test` 372 files / 5496 tests passed; desktop app frontend `npm run check`, `npm test` (30 files / 411) and `npm run build` ok; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps passed; `oxfmt --check` on the changed files clean.

## Acceptance criteria
- [x] The registry has `science`; the frame shows no Skip/Back/Continue while installing
- [x] Desktop frontend type check and build pass
- [ ] (live) the wait, the questions, the answers, the outcomes, Esc: task 005

## Follow-ups / TODO(verify)
Live: `AskCard` focus and group name inside `StepFrame`'s centred scrolling content; the layout-effect timing on a daemon with no `providerAuth`.
