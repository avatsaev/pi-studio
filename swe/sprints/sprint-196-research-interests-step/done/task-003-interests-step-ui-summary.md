# Task 003 — InterestsStep, SummaryStep, removal of the science step — Summary

- **Sprint:** sprints/sprint-196-research-interests-step
- **Completed:** 2026-12-15 (visual proof in task-004)
- **Status:** done

## What was implemented
`InterestsStep.tsx` (`data-onboarding-step="interests"`): the wait "Installing science tools…" from `interestsPlan`; `unavailable` ends the step; when ready `listSkills()` once, `categoriesFor`; no categories or a failed call → `skipped`. Screen: question, subtitle, Select all (native checkbox, `indeterminate` for mixed) with "<n> selected", a divider, one native checkbox per non-`always` category. Continue only, "Saving…" while `setSkillCategories` runs per `requestsFor` (a rejection counts as not ok), then `interestsEnded` with `interestsOutcome`. `use-interests-eligibility.ts` (layout effect, flag `skillCategories`) replaces the science hook. `SummaryStep.tsx` passes `interests` and the `summaryButtonLabel`. Deleted: `ScienceStep.tsx` + CSS, `science-work-store`, `science-agents`, `science-leftovers` (with tests), `hooks/use-science-leftovers.ts`, `withoutScienceAgents` and its test case; comments referring to them trimmed (`agent-session-entry.ts`, `StepFrame.tsx`).

## Files changed
`InterestsStep.tsx`, `InterestsStep.module.css`, `use-interests-eligibility.ts` (new); `Onboarding.tsx`, `onboarding-steps.tsx`, `SummaryStep.tsx`, `StepFrame.tsx`, `shell/WorkbenchBoot.tsx`, `hooks/use-session-restore.ts`, `hooks/restore-hydration.test.ts`, `sessions/agent-session-entry.ts`; deletions above; `packages/workbench/AGENTS.md`, `README.md` (onboarding file list and the skills panel line).

## Build & test results
```
npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/hooks   30 files, 415 passed
grep -rn "molagent:onboarding\|ScienceStep\|science-work-store\|SCIENCE_AGENT_LABEL" packages/workbench/src   no matches
```
Wave gate (2026-12-15): `npm run build` ok; `npm run typecheck` 0 errors; `npm run lint` only pre-existing `no-array-sort` warnings (public-api.test.ts, use-explorer.ts); `npm test` 484 files / 7464 tests passed; `npm run fmt:check` flags only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixtures (pre-existing).

## Acceptance criteria
- [x] The grep finds nothing.
- [~] Keyboard (Tab reaches Select all, each checkbox and Continue; Space toggles): native inputs, not yet exercised; task-004. Enter on a checkbox follows `stepKeyAction` (unchecked).
