# Task 003 — Catalog reader and categories on `skills_list`

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** feature
- **Area:** server (resources)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002

## Goal
`skills_list` carries each package's categories (from its declared catalog) and each skill's category, with
the on/off state derived from Pi's filter.

## Scope references
- `swe/features/skill-categories.md` K1–K3, K5, K10, § Package contract, § Wire, § Error handling
- `packages/server/src/resources/skill-catalog.ts` (`buildCatalog`, `CatalogSkill.baseDir`, `CatalogPackage`)
- `packages/server/src/resources/wire.ts` (service → wire types)
- `packages/server/src/resources/resource-service.ts` (`list()`)

## What to build
- `packages/server/src/resources/skill-categories.ts` (pure over injected file readers):
  - `readPackageCatalog(packageRoot)`: `package.json` → `piStudio.skillCategories` → the catalog file; validate per
    § Package contract (version 2, ids, labels, folders, limits, no nested folders, 64 KiB); returns the catalog or
    a reason. One `warn` log per package and catalog modification time (the caller holds the memo).
  - `categoryOfSkill(relPath, catalog)`: the category whose field folder is a prefix-folder of the skill's
    `SKILL.md` path relative to the package root; `undefined` when none.
  - `categoryStates(catalog, skillsFilter, skills)`: per category `enabled` (always, or none of its exact
    `!<folder>/**` rules present) and `skillCount`.
  - `categoryRule(folder)`: `"!" + folder + "/**"` (shared with task-004).
- `skill-catalog.ts` / `wire.ts`: for package skills, compute `relative(baseDir, path)` (the toggle's base) and set
  `category`; for each package with a valid catalog, set `skillCategories`. Packages without a catalog: unchanged.
- `packages/server/AGENTS.md`: the new module in the resources layout.

## Out of scope
Writing filters (task-004), reconcile (task-005).

## Acceptance criteria
- [ ] Unit: valid catalog → categories in order with states from a filter array; each invalid case of § Package
      contract → no categories plus one warning; version ≠ 2 → none; a missing folder → 0 skills; a skill under
      no field → no `category`; a user glob excluding a folder does not make the category off (exact rule only).
- [ ] A list with a package without the `piStudio` key is byte-identical to today's.

## Test / verification plan
- `npx vitest run packages/server/src/resources/skill-categories.test.ts packages/server/src/resources/skill-catalog.test.ts`
- `npm run build:server`

## Notes
The list is re-derived on every call (no cache, D-skills); reading one small JSON file per declaring package is
within that budget. Never follow a catalog path outside the package root (resolve and compare).
