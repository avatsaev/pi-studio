# Task 002 — One optimistic-mutation helper for skill and category switches

- **Sprint:** sprints/sprint-199-skill-categories-review-workbench
- **Status:** done
- **Type:** refactor
- **Area:** packages/workbench (features/skills)
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** none

## Goal
`useSkillToggle` and `useSkillCategoryToggle` share one implementation of pending map, error map, snapshot, patch,
answer, rollback.

## Context / why
Review finding 8: the category hook copied the toggle hook line for line.

## Scope references
- `packages/workbench/src/features/skills/use-skills.ts` (+ `use-skills.test.ts`)

## What to build
- A module-private hook, e.g. `useOptimisticSkillsMutation<A>({key, patch, call, fallback})` returning
  `{errors, pending, run, clearError}`; both public hooks keep their exported shapes (`rowErrors`/`toggle`,
  `errors`/`toggleCategory`, `available`) so `SkillsPanel.tsx` does not change.

## Acceptance criteria
- [ ] Existing `use-skills.test.ts` and `applyOptimistic*` tests pass unchanged.
- [ ] No duplicated pending/error/rollback blocks remain in `use-skills.ts`.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/skills`, `npx tsc -b packages/workbench`.
