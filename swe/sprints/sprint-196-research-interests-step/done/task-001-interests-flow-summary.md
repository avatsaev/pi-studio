# Task 001 — Onboarding flow: the `interests` step, its model and the summary rows

- **Sprint:** sprints/sprint-196-research-interests-step
- **Status:** done
- **Type:** feature
- **Area:** workbench (onboarding)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-193/task-002

## Goal
The pure decisions of the research-interests step and the new summary, tested, with the science step's model gone.

## Scope references
- `swe/features/desktop-onboarding.md` § Addition 2026-12-15 (R1–R10, R12)
- `swe/features/skill-categories.md` K1, K11, K13
- `packages/workbench/src/features/onboarding/onboarding-flow.ts` (`science` step, `ScienceOutcome`,
  `scienceEligibility`/`scienceEnded`, `PersonaPlan`), `onboarding-flow.test.ts`
- `packages/workbench/src/features/onboarding/science-step.ts`, `science-step.test.ts` (to replace)
- `packages/workbench/src/features/onboarding/summary-step.ts`, `summary-step.test.ts`
- `packages/workbench/src/features/onboarding/app-name.ts` (the app title per persona)
- `packages/workbench/src/features/onboarding/step-keys.ts`, `onboarding-store.ts`

## What to build
- Flow: step `interests` replaces `science`; events `interestsEligibility {eligible}` and `interestsEnded
  {outcome}`; `InterestsOutcome` = `{kind:"saved", labels, alwaysLabels, setup?} | {kind:"save_failed", setup?} |
  {kind:"unavailable"} | {kind:"skipped"}`; the summary reads `outcome` (`skipped` also when the step was not
  entered for a persona with packs).
- `PersonaPlan` gains `packLabel` ("MolAgent science tools" for `scientist`).
- `interests-step.ts` (pure): eligibility (R2: packs, connected, no hand-over, `skillCategories`);
  `interestsPlan(packRequest)` (installing / unavailable / ready, from `packWait`, renamed from `scienceWait`);
  `categoriesFor(packIdentities, skillsList)` (R5); the checkbox model: initial ticks from `default`, Select all
  `checked | unchecked | mixed`, toggle all, "<n> selected"; `requestsFor(ticks)` (R7: one per package, every
  non-always id).
- `summary-step.ts`: labels "Connection", "Model providers", the persona's `packLabel`; no "Kind of work"; "Skill
  categories" and "Machine setup" per R9; the button label "Start using <app title>" exported for the component.
- Delete `science-step.ts` and its test; update the flow, summary and store tests.

## Out of scope
Components (task-003), persona texts (task-002).

## Acceptance criteria
- [ ] Unit: every R2/R4/R5/R8/R9 branch; Select all states and count; requests built from ticks; "Coding" summary
      unchanged except the renamed rows ("Connection", "Model providers").

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`
- `npm run typecheck`

## Notes
TODO(verify) in the onboarding spec: whether the pack request's answer names the installed identities (R5); fall
back to `listExtensionPacks()` if not.
