# Task 003 — Catalog reader and categories on `skills_list` — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
New pure module `packages/server/src/resources/skill-categories.ts` (names no package): `readPackageCatalog(root)` → `{status:"none"}` (no `piStudio.skillCategories`, no warning) | `{status:"invalid", reason, mtimeMs}` | `{status:"ok", catalog, mtimeMs}`; `categoryOfSkill`, `categoryStates` (exact `!<folder>/**` rules only), `categoryRule`, `categoryFolders`. Zod schema; the catalog path is checked lexically and by real path (a symlink leaving the package root is rejected). `buildCatalog` sets `category` per package skill (from `relative(baseDir, path)`) and `skillCategories` per package with a valid catalog; `ResourceService.buildCatalogFor` logs one warning per package root and catalog mtime. Packages without the key list as before.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/resources/skill-categories.ts` | new |
| `packages/server/src/resources/skill-categories.test.ts` | new, 42 tests |
| `packages/server/src/resources/skill-catalog.ts` (+ test, 2 tests) | `category`, `skillCategories`, `onInvalidCatalog`, `catalogIo` |
| `packages/server/src/resources/wire.ts` | maps the new fields |
| `packages/server/src/resources/resource-service.ts` | `buildCatalogFor`, warning memo |
| `packages/server/AGENTS.md` | resources layout |

## Deviations
- `catalogIo` and `onInvalidCatalog` added to `BuildCatalogContext` (the catalog builder holds no logger; the memo is the caller's).
- Folders containing `\` or an empty segment (`a//b`) are also rejected (not in the spec's list; folders are `/`-separated).

## Build & test results
```
npx vitest run skill-categories / skill-catalog / resource-service / skills-rpc tests   121 passed
npm run build:server                                                                   clean
```
Gate (2026-12-15): `npm run build` ok; `npm run typecheck` ok; lint clean for the touched files; `npm test` 487 files / 7448 tests passed.

## Acceptance criteria
- [x] Unit: valid catalog, each invalid case, version ≠ 2, missing folder → 0 skills, skill under no field → no `category`, user glob does not turn a category off.
- [x] A package without the key lists as before (existing tests pass unchanged; the new fields are `undefined`, so JSON omits them; not diffed byte for byte).
