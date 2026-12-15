# Task 001 — Skills presentation in one pass; package-off switches; error texts

- **Sprint:** sprints/sprint-199-skill-categories-review-workbench
- **Status:** done
- **Type:** refactor + bugfix
- **Area:** packages/workbench (features/skills)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Groups are built once with the search applied first; a switched-off package's category switches are disabled; every
domain error of the feature has a message (K21).

## Context / why
Review findings 3 and 7: rows lived in three views (`rows`, `categories[].skills`, `otherSkills`) and
`filterSkillGroups` re-filtered all three with `countText` decided twice in nested ternaries; `expandable` always
equals `enabled` (the daemon sets `enabled` for `always`). A switched-off package showed live-looking switches that
always failed with the raw string `package_off`.

## Scope references
- `swe/features/skill-categories.md` K21, § Settings → Skills
- `packages/workbench/src/features/skills/skills-presentation.ts` (+ `.test.ts`), `SkillsPanel.tsx`

## What to build
- `buildSkillGroups(skills, packages, query = "")`: filter rows by the query first, drop empty groups, then build
  categories from the filtered rows (searching: categories without a match hidden; off category count
  "<n> match(es)"; enabled non-always none; always "<n> skills"; not searching: always/off "<n> skills", empty
  enabled "No skills yet."). `filterSkillGroups` and `CategoryRow.expandable` removed (use `enabled`).
- `SkillGroup.categoriesLocked` (or equivalent): true when `packageInfo.enabled === false`; the panel disables the
  switches and shows "This package is switched off in Settings → Extensions."
- `KNOWN_ERROR_MESSAGES`: `category_off`, `package_off`, `no_categories` (texts per the spec); `invalid_category`
  shows the daemon's `message` (already the rule).
- Migrate the presentation tests from `filterSkillGroups` to the query parameter; same visible behaviour.

## Acceptance criteria
- [ ] Tests: search keeps the previous visible results (categories hidden without match, off count "n matches", other skills filtered).
- [ ] Test: an off package's group says its categories are locked.
- [ ] Test: the three error codes map to their texts.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/skills`, `npm run build:workbench` (or `npx tsc -b packages/workbench`).
