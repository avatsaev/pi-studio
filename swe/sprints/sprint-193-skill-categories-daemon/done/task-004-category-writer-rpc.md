# Task 004 — Category writer, `skills_set_categories_request`, `category_off`

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** feature
- **Area:** server (resources, daemon bootstrap)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002, task-003

## Goal
The daemon turns categories on and off by editing only the package's `skills` filter, and refuses per-skill
toggles inside an off category.

## Scope references
- `swe/features/skill-categories.md` K4–K7, K12, § Storage algorithm, § Wire (errors), § Error handling
- `packages/server/src/resources/toggle-patterns.ts` (`applyPackageToggle`, `replacePattern`, the collapse rule)
- `packages/server/src/resources/resource-service.ts` (`setEnabled`, the immediate write path outside the queue, D21)
- `packages/server/src/resources/package-switch.ts` (`isPackageOff`)
- `packages/server/src/resources/skills-rpc.ts`, `packages/server/src/daemon/bootstrap.ts` (registration, features)

## What to build
- Pure, in `toggle-patterns.ts` (or `skill-categories.ts`): `applyCategoryChanges(entry, catalog, changes)` and
  `reconcileCategoryRules(skills, catalog)` per § Storage algorithm: add/remove exact rules, drop `+p` under an off
  folder, keep every other pattern in place and order, never leave `skills: []`, collapse to the bare source when
  no filter array remains; return "unchanged" when nothing moves.
- `ResourceService.setCategories(source, enabled)`: same lock/write path as `setEnabled` (Pi `SettingsManager`,
  `flush`, own-write marker), then the re-list and `skills_changed("mutation")`. Errors `not_found`,
  `no_categories`, `invalid_category`, `package_off`, `settings_unreadable`.
- `setEnabled`: a package skill whose category is off → `{ok:false, error:"category_off"}`, nothing written.
- `skills-rpc.ts`: handler with shape validation; registered in `bootstrap.ts` only (dev daemon unchanged, D17);
  `skillCategories` advertised by the production daemon only.
- `packages/server/AGENTS.md`: the RPC and the writer rule (only `skills`, never `[]`).

## Out of scope
Reconcile triggers outside a write (task-005); the planner (task-006).

## Acceptance criteria
- [ ] Unit (pure): off adds one rule per folder (also missing folders); on removes them; `+p` under the folder
      dropped, `-p` kept; unrelated patterns untouched; empty array removed and entry collapsed; partial rules
      completed by the reconcile.
- [ ] Service test with a temp agent folder: the written `settings.json` matches; `extensions`, `prompts`,
      `themes` never appear; errors for each refusal; `category_off` on a toggle.
- [ ] Re-running the same request writes nothing (no file modification).

## Test / verification plan
- `npx vitest run packages/server/src/resources`
- `npm run build:server`

## Notes
Same-source matching as `applyPackageToggle` (entry found by the listed `source`). A package whose entry is a bare
string is upgraded to `{source, skills}` only when a rule is added.
