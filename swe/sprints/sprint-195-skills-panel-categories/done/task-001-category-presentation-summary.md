# Task 001 — Skills presentation: category groups, search, no curated confirmation — Summary

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
A package group with `PiPackageInfo.skillCategories` carries `categories` (catalog order) and `otherSkills`; others stay flat. `CategoryRow`: `id`, `label` ("<label> (always on)" for `always`), `always`, `enabled`, `skillCount`, `expandable` (always or enabled), `skills` (by name), `emptyText` "No skills yet." (enabled and empty), `countText` ("18 skills" / "1 skill" / "0 skills"; set for `always` and off rows). Search keeps matching skills in categories and other skills, hides categories without a match, and an off category with matches shows "<n> matches"/"1 match". `requiresCuratedConfirm` and its tests removed (its use in SkillsPanel's toggle handler removed minimally; task-003 built on top).

## Files changed
`packages/workbench/src/features/skills/skills-presentation.ts` (+ test), `SkillsPanel.tsx` (confirm state and block removed).

## Build & test results
```
npx vitest run packages/workbench/src/features/skills/skills-presentation.test.ts   56 passed
```
Wave gate (2026-12-15): `npm run build` ok; `npm run typecheck` 0 errors; `npm run lint` only pre-existing `no-array-sort` warnings (public-api.test.ts, use-explorer.ts); `npm test` 484 files / 7464 tests passed; `npm run fmt:check` flags only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixtures (pre-existing).

## Acceptance criteria
- [x] Tests: grouping by `category` in catalog order; empty category on; populated category off; always row; other skills; search cases; package without categories flat. Not covered by a test: an empty category that is off (a count text "0 skills", same code path as a populated off one).
