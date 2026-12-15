# Task 005 — Reconcile after syncs, updates and at start — Summary

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
`ResourceService.reconcileCategories()`: `reconcileCategoryRules` over every package with a valid catalog and an object entry; packages switched off in Settings → Extensions skipped; one `SettingsManager` write for all changed entries; under the shared `piPackagesLock`; `skills_changed("external")` only when something was written; never throws (warning log). `bootstrap.ts` `onChanged` treats reasons `sync` and `update` alike: broadcasts `skills_changed("external")` (before: update only) then runs the reconcile. The boot sync ends through `notifyChanged("sync")` even with `autoSync: false`, so the same hook is the reconcile at start.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/resources/resource-service.ts` (+ test, 4 tests) | `reconcileCategories`, `reconcileLocked` |
| `packages/server/src/daemon/bootstrap.ts` (+ test, 2 tests) | `onChanged` sync/update → broadcast + reconcile |
| `packages/server/AGENTS.md` | triggers and rules; a bullet that said the extensions service sends no `skills_changed` rewritten |

## Deviations
- A sync end that also wrote rules sends two `skills_changed("external")` broadcasts (sync end, reconcile). The "once" test covers the no-write case; it compares the `skills_changed` count with the `extension_packs_changed` count of the same syncs (the boot sync's broadcast may not reach a client).
- The new bootstrap tests set `process.env.HOME` to the temp home and restore it in `finally` (`ResourceService` reads `homedir()`).

## Build & test results
```
npx vitest run bootstrap.test.ts resources extensions   20 files, 437 tests passed (before a test-helper hoist; the two new bootstrap tests re-run after it: passed)
npm run build:server                                    clean
```
Gate (2026-12-15): `npm run build` ok; `npm run typecheck` ok; lint clean for touched files; `npm test` 487 files / 7473 tests passed. `npm run fmt:check` reports only `.pw.mjs`, `.pwserver.mjs` (untracked, not this change) and three `context_settings_*` fixture JSONs (pre-existing).

## Acceptance criteria
- [x] A catalog gaining a folder in an off category gets its rule at start (bootstrap test) and after `reconcileCategories()` (service test); an on category gets nothing; nothing written (bytes, mtime, no broadcast) when nothing changes. A manual sync/update was not driven end to end; sprint-197/task-002 covers it live.
- [x] A sync end broadcasts `skills_changed` once (no-write case).

## Follow-ups
A `pi update` run outside Pi Studio is not reconciled (documented gap).
