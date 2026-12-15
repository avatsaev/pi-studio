# Task 004 — Category writer, `skills_set_categories_request`, `category_off` — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
Pure rule functions in `skill-categories.ts`: `applyCategoryChanges(entry, catalog, changes)` (§ Storage algorithm; returns `undefined` when nothing moves; runs the reconcile on its result), `reconcileCategoryRules(skills, catalog)`, `findInvalidCategory`. `ResourceService.setCategories(source, enabled)`: immediate write outside the queue through Pi's `SettingsManager` + `flush`; checks in order `settings_unreadable`, `not_found`, `no_categories`, `invalid_category`, `package_off`; an unchanged request writes and broadcasts nothing; a write broadcasts `skills_changed("mutation")` and returns the re-listed answer. `setEnabled` answers `category_off` for a package skill of an off category (both directions), writing nothing. Handler `skills_set_categories_request` validates shape (malformed → `{ok:false}`, not `rpc_error`).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/resources/skill-categories.ts` (+ test) | the three pure functions |
| `packages/server/src/resources/skill-catalog.ts` | internal `skillCatalog` on `CatalogPackage` (never mapped to the wire) |
| `packages/server/src/resources/resource-service.ts` (+ test) | `setCategories`, `category_off` |
| `packages/server/src/resources/skills-rpc.ts` (+ test) | handler |
| `packages/server/AGENTS.md` | writer rules, the RPC |

## Deviations
- No code for the `skillCategories` flag: `bootstrap.ts` advertises every `SERVER_FEATURES` key, and the dev daemon registers no `skills_*` handlers.

## Build & test results
```
npx vitest run packages/server/src/resources   10 files, 192 passed
npm run build:server                           clean
npx oxlint packages/server/src/resources       clean
```
Gate (2026-12-15): `npm run build` ok; `npm run typecheck` ok; `npm test` 487 files / 7467 tests passed.

## Acceptance criteria
- [x] Pure: off adds one rule per folder (missing folders too); on removes; `+p` dropped, `-p` kept; unrelated patterns untouched; empty array removed, entry collapsed; partial rules completed.
- [x] Service on a temp agent folder: written `settings.json` matches; `extensions`/`prompts`/`themes` never appear; each refusal; `category_off`.
- [x] Re-running the same request leaves `settings.json` byte-identical (mtime unchanged), no second broadcast.
