# Task 001 — Skills presentation: category groups, search, no curated confirmation

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Status:** done
- **Type:** feature
- **Area:** workbench (skills)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-193/task-002

## Goal
The pure model of Settings → Skills groups a package with categories by category, as § Settings → Skills of the
spec, and no longer asks for a curated confirmation.

## Scope references
- `swe/features/skill-categories.md` § Settings → Skills, K9, K12
- `swe/features/skills-manager.md` § Panel, § Toggle
- `packages/workbench/src/features/skills/skills-presentation.ts` (`SkillGroup`, `buildSkillGroups`,
  `filterSkillGroups`, `requiresCuratedConfirm`), `skills-presentation.test.ts`

## What to build
- A package group gains optional `categories: CategoryRow[]` (catalog order) and `otherSkills` (skills with no
  `category`), built when `PiPackageInfo.skillCategories` is present; otherwise today's flat `skills`.
- `CategoryRow`: `id`, `label` ("<label> (always on)" for `always`), `always`, `enabled`, `skillCount`,
  `expandable` (always or enabled), `skills` sorted by name, `emptyText` "No skills yet." when enabled and empty,
  `countText` ("18 skills", "1 skill", "0 skills") shown when collapsed and not expandable, and for `always`.
- Search: within categories keep matching skills; hide categories without a match; an off category with matches
  keeps its count text as "<n> matches" (or "1 match").
- Remove `requiresCuratedConfirm` and its tests.

## Acceptance criteria
- [ ] Tests: grouping by `category` in catalog order; an empty category on/off; always row; other skills; search
      cases; packages without categories unchanged.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/skills/skills-presentation.test.ts`
- `npm run typecheck`
