# Task 002 — `useSkills`: optimistic category switch

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Status:** done
- **Type:** feature
- **Area:** workbench (skills)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** sprint-193/task-002

## Goal
The skills hook switches a category the way it switches a skill: optimistic, rolled back on `{ok:false}`.

## Scope references
- `swe/features/skill-categories.md` § Settings → Skills
- `packages/workbench/src/features/skills/use-skills.ts`, `use-skills.test.ts` (the toggle mutation)

## What to build
- `toggleCategory(source, id, enabled)`: sets the package's category `enabled` (and its skills' `enabled`, so
  counts and rows read right) in the cached list at once; calls `setSkillCategories(source, {[id]: enabled})`;
  replaces the cache with the answer's `skills`/`packages`, or restores and surfaces the error like the toggle.
- Available only when `server_info.features.skillCategories` is true.

## Acceptance criteria
- [ ] Tests (pure parts): the optimistic update and the rollback, like the existing toggle tests.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/skills/use-skills.test.ts`
- `npm run typecheck`
