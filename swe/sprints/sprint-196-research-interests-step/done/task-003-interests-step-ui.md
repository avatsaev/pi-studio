# Task 003 — InterestsStep, SummaryStep, and removal of the science step

- **Sprint:** sprints/sprint-196-research-interests-step
- **Status:** done
- **Type:** feature
- **Area:** workbench (onboarding, sessions, shell)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
The research-interests screen works end to end in the onboarding, the summary shows R9, and the temporary-agent
code is gone.

## Scope references
- `swe/features/desktop-onboarding.md` § Addition 2026-12-15 (R1–R12)
- `packages/workbench/src/features/onboarding/ScienceStep.tsx` (wait layout to reuse), `onboarding-steps.tsx`,
  `Onboarding.tsx`, `use-science-eligibility.ts`, `SummaryStep.tsx`, `StepFrame.tsx`, `pack-install-store.ts`
- To delete: `ScienceStep.tsx`, `ScienceStep.module.css`, `science-work-store.ts`, `science-agents.ts`,
  `science-leftovers.ts` (and their tests), `packages/workbench/src/hooks/use-science-leftovers.ts`, its uses in
  `Onboarding.tsx` and `shell/WorkbenchBoot.tsx`, `withoutScienceAgents` in `hooks/use-session-restore.ts`,
  the label case in `hooks/restore-hydration.test.ts`

## What to build
- `InterestsStep.tsx` (`data-onboarding-step="interests"`): the wait (R3) as today's; then title, question,
  subtitle (R6, app title from `app-name.ts`); one panel with Select all (native checkbox, `indeterminate` for
  mixed), "<n> selected", divider, one native checkbox per category; Continue only, "Saving…" while the requests
  run (R7); dispatches `interestsEnded`. Reads `listSkills()` once the pack is installed.
- `use-interests-eligibility.ts` replaces `use-science-eligibility.ts` (flag, no `extensionUi`/home folder).
- `SummaryStep.tsx`: rows from task-001, button "Start using <app title>".
- Delete the files listed above; no leftover-agent cleanup remains (R12).
- `packages/workbench/AGENTS.md` / `README.md`: onboarding file list.

## Acceptance criteria
- [ ] `grep -rn "molagent:onboarding\|ScienceStep\|science-work-store\|SCIENCE_AGENT_LABEL" packages/workbench/src`
      finds nothing.
- [ ] Keyboard: Tab reaches Select all, each checkbox and Continue; Space toggles.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/hooks`
- `npm run build:workbench`, `npm run typecheck`, `npx oxlint <changed files>`
