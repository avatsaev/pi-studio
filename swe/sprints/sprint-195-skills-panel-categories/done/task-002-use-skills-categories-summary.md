# Task 002 — `useSkills`: optimistic category switch — Summary

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`applyOptimisticCategoryToggle(data, source, categoryId, enabled)` (pure, non-mutating; sets that package's category `enabled` and its skills' `enabled`) and `useSkillCategoryToggle()` returning `{available, errors, pending, toggleCategory(source, id, enabled), clearError}`. On success the cache is replaced with the answer's `skills`/`packages`; on `{ok:false}` or a thrown error the exact prior cache is restored and the error recorded. `available` reads `server_info.features.skillCategories`; `toggleCategory` does nothing without it. `errors`/`pending` are keyed by package `source` (the spec's error and in-flight state is per package).

## Files changed
`packages/workbench/src/features/skills/use-skills.ts` (+ test, 3 new tests).

## Build & test results
```
npx vitest run packages/workbench/src/features/skills/use-skills.test.ts   7 passed
```
Wave gate (2026-12-15): `npm run build` ok; `npm run typecheck` 0 errors; `npm run lint` only pre-existing `no-array-sort` warnings (public-api.test.ts, use-explorer.ts); `npm test` 484 files / 7464 tests passed; `npm run fmt:check` flags only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixtures (pre-existing).

## Acceptance criteria
- [x] Pure parts tested (optimistic update for the right package and category, no input mutation, package without categories). The rollback lives in the hook (no jsdom by convention): covered by the live check (s195/t004).
