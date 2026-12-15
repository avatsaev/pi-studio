# Task 003 — Onboarding ticks follow the daemon's current choice; switched-off packages skipped

- **Sprint:** sprints/sprint-199-skill-categories-review-workbench
- **Status:** done
- **Type:** bugfix
- **Area:** packages/workbench (features/onboarding)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
A second desktop or a reinstall going through the Scientist onboarding does not overwrite category choices already
made on the daemon (K22).

## Scope references
- `swe/features/skill-categories.md` K22; `swe/features/desktop-onboarding.md` R5, R6
- `packages/workbench/src/features/onboarding/interests-step.ts` (+ `interests-step.test.ts`)

## What to build
- `InterestsCategory` gains `enabled` (from `SkillCategoryInfo.enabled`).
- `initialTicks`: per group, when any non-`always` category is off, tick = `enabled`; else tick = `default`.
- `groupOf`: a package with `enabled === false` yields no group.

## Acceptance criteria
- [ ] Tests: fresh package (all on) → defaults; package with one category off → current states; switched-off package → not listed (step skipped when it is the only one).

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`.
