# Task 001 — Category manifest: folder contract, rename, lighter reader, pure planners

- **Sprint:** sprints/sprint-198-skill-categories-review-daemon
- **Status:** done
- **Type:** refactor
- **Area:** packages/server (resources)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
The package's category file has the K17 contract (`categories[].folders`), one name (`CategoryManifest`), one reader
without an I/O seam, and its write/reconcile logic is pure and lives next to it, not in `ResourceService`.

## Context / why
Code review findings 4, 5, 6, 10, 12, 13 (`swe/features/skill-categories.md` K17, K20): the field layer added ids and
three validation rules for nothing the daemon needs; a category with zero fields could not be turned off; "catalog"
named two concepts in one module; the reader checked containment and size twice, threaded `mtimeMs` only to
de-duplicate a log line, and had an injected `CatalogIo` its tests did not need; the folder check was a denylist
(`@(a|b)` passed).

## Scope references
- `swe/features/skill-categories.md` K17, K20, § Package contract, § Storage algorithm, § Reconcile
- `packages/server/src/resources/skill-categories.ts` (+ `.test.ts`)
- `packages/server/src/resources/skill-catalog.ts` (+ `.test.ts`): `readPackageCatalogs`, `CatalogPackage.skillCatalog`, `onInvalidCatalog`
- `packages/server/src/resources/resource-service.ts`: `warnedCatalogs`, `buildCatalogFor`, `setCategories`, `reconcileLocked` (adapt to the new names and pure functions only; locking is task-002)
- `packages/server/src/resources/category-filters.pi.test.ts`, `resource-service.test.ts`, `daemon/bootstrap.test.ts` (fixtures written in the old contract)

## What to build
- Contract: `{catalog: 2, setup?, categories: [{id, label, folders: string[1..16], always?, default?}]}` (1–32
  categories, ≤ 64 folders in all). Folder: every `/` segment matches `^[A-Za-z0-9._-]+$` and is not `.`/`..`; no
  folder equals or is inside another, across all categories. Unknown keys (a top-level `fields`) ignored.
- Rename: `SkillCatalog` → `CategoryManifest`, `readPackageCatalog` → `readCategoryManifest(packageRoot)`,
  `CatalogPackage.skillCatalog` → `categoryManifest`, `onInvalidCatalog` → `onInvalidManifest`, `MAX_CATALOG_BYTES`
  → `MAX_MANIFEST_BYTES`, `warnedCatalogs` → `warnedManifests`. `CatalogField`, `categoryFolders`, `CatalogIo` and the
  `catalogIo` context field are removed.
- Reader: real-path containment only (`realpath` of root and file); one size check (`stat`); result
  `{status:"none"} | {status:"invalid", reason} | {status:"ok", manifest}` (no `mtimeMs`). The warn memo key is
  `<root>\0<reason>`.
- Package root (K20): `buildCatalog` reads manifests from `packages.listConfiguredPackages()[].installedPath` (user
  scope), no longer from resolved resources' `baseDir`. Export a helper reused by task-002, e.g.
  `readManifests(configured): Promise<Map<identity, CategoryManifest>>` taking an `onInvalid` callback.
- Pure planners in `skill-categories.ts`, used by `ResourceService` (which keeps only open/lock/write/broadcast):
  - `planCategoryWrite(entries, source, manifest, changes)` → `{error: "not_found" | "invalid_category" | "package_off", message?} | {entries}` (`entries` unchanged reference when nothing moves). `invalid_category` carries `message` naming the id (K23).
  - `reconcileEntries(entries, manifestsByIdentity)` → new array or the same reference when nothing changed.
- Update every fixture catalog in the listed tests to `folders`.

## Out of scope
The lock, `settings_unreadable`, one-build `setCategories`, reconcile without `resolve()` (task-002); bootstrap (task-003).

## Acceptance criteria
- [ ] A category with `folders: []`, a folder `packs/@(a|b)`, `packs/a b`, `./x`, `a//b`, two equal folders, or a folder inside another's → invalid manifest (unit tests).
- [ ] A manifest keeping a top-level `fields` key (pi-molagent's) and categories with `folders` is valid.
- [ ] A symlinked manifest pointing outside the package root is invalid; one inside is valid (temp-dir tests, no fake I/O).
- [ ] One warning per package and reason across repeated lists (resource-service test).
- [ ] `planCategoryWrite`/`reconcileEntries` cover off/on, `+p` drop, `-p` kept, collapse to bare source, `package_off`, unknown/always id with `message`.
- [ ] `grep -rn "SkillCatalog\|CatalogIo\|readPackageCatalog\|skillCatalog\b" packages/server/src` finds nothing.

## Test / verification plan
- `npm run build:server` (or `npx tsc -b packages/server`), `npx vitest run packages/server/src/resources packages/server/src/daemon/bootstrap.test.ts`.
