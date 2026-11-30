# Task 003 — Describe: every pack, off statuses, syncInProgress — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`ExtensionsService.describe()` lists every catalog pack in catalog order: `core` and selected packs keep the planner statuses, every other pack gets `not_selected` (identity absent from Pi's `settings.json`) or `left_installed` (present). `syncInProgress` is true while the service mutex is held or has waiters (p-limit `activeCount`/`pendingCount`); list and set responses carry it.

## Files created / changed
| File | Change |
|---|---|
| `packages/server/src/extensions/sync-planner.ts` | `not_selected`, `left_installed`, `describeUnselected()` |
| `packages/server/src/extensions/wire.ts` | statuses in the wire map |
| `packages/server/src/extensions/extensions-service.ts` | `describe()` merge + `syncInProgress` |
| `packages/server/src/extensions/extensions-rpc.ts` | `syncInProgress` passed through |
| `packages/server/src/extensions/extensions-service.test.ts`, `extensions-rpc.test.ts` | updated counts; new `not_selected`, `left_installed`, `syncInProgress` tests |
| `packages/server/AGENTS.md` | contract documented |

## Build & test results
`npx tsc -b packages/server` ok; `npx vitest run packages/server/src/extensions packages/server/src/daemon/bootstrap.test.ts`: 10 files, 164 tests passed.

## Acceptance criteria
- [x] Nothing selected: list holds core and science, pi-molagent `not_selected`; with it in `settings.json`, `left_installed`
- [x] `syncInProgress` true while a sync holds the mutex, false otherwise (gated-spawn test)
- [x] Existing assertions updated

## Follow-ups / TODO(verify)
`extensions list --local` in the CLI still uses `planSync` and lists only core and selected packs: added to 159/t006's notes. Deprecated entries of an unselected pack keep `deprecated: true` and take the off statuses (author choice).

## Wave gate
Wave 2 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 354 files / 5245 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
