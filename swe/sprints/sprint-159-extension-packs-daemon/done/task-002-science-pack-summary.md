# Task 002 — Catalog: molagent becomes science — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Pack slug `science`, title "Science", the spec's description; entry unchanged; no alias, so `molagent` is an unknown slug.

## Files created / changed
| File | Change |
|---|---|
| `packages/server/src/extensions/curated-packs.ts` | renamed pack, comments |
| `packages/server/src/extensions/curated-packs.test.ts` | `science` selection test; `molagent` reported unknown |

## Build & test results
`npx vitest run packages/server/src/extensions/curated-packs.test.ts`: 15 passed. oxfmt, oxlint clean.

## Acceptance criteria
- [x] `selectEntries(CURATED_PACKS, ["science"])` yields core then pi-molagent; `["molagent"]` is in `unknownSlugs`
- [x] `checkCatalogInvariants` passes

## Follow-ups / TODO(verify)
Repo grep found no other code naming the slug (other `molagent` hits are the `molagent.ai` domain).

## Wave gate
Wave 1 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0 (warnings only, none in changed files); `npm test` 352 files / 5134 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the two shell tests and one app test that assumed no settings.json after open were updated. `npm run fmt:check` reports 25 pre-existing files; none is a changed file.
