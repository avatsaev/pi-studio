# Task 004 — The science step's screen and the summary's rows

- **Sprint:** sprints/sprint-164-science-work-step
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (features/onboarding)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
The `science` step renders the wait and then molagent's questions with the workbench's dialog cards, and
the summary shows the two new rows.

## Context / why
Grill D28, D30, D32; spec § Addition S1, S3, S5, S8, S9.

## Scope references
- Spec § Addition 2026-12-06
- `features/onboarding/onboarding-steps.tsx` (`STEP_COMPONENTS`), `StepFrame.tsx`, `ProviderStep.tsx` (a step that mounts outside Settings), `SummaryStep.tsx`, `use-daemon-step.ts` (`useDaemonFollower`: where eligibility is known)
- `features/agent-ui/AskCard.tsx` (`AskCard` props: `item`, `connector`, `autoFocus`, `sessionTitle`), `ask-list.ts`
- task-001's reducer events, task-002's store

## What to build
- `ScienceStep.tsx` (+ CSS, design tokens only): `data-onboarding-step="science"`, title "Your science work"; while installing: "Installing science tools…" with a progress indicator and no action buttons; then starts the runner once and shows the current pending dialog as an `AskCard` (`sessionTitle` "MolAgent", focused); when the runner ends, dispatches `scienceEnded`.
- Eligibility (S2) dispatched where the follower knows persona, connection, `extensionUi` and `homeDir`.
- `SummaryStep.tsx` renders task-001's rows.
- Keyboard: Enter does not skip the step (D32); the card's own keys work.

## Acceptance criteria
- [ ] The step registry has `science`; the frame shows no Skip/Back/Continue while installing.
- [ ] `npm run build` of the desktop frontend passes; type check clean.
- [ ] (live, orchestrator) carried into task-005.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/features/agent-ui`
- `npx tsc -b packages/workbench`
