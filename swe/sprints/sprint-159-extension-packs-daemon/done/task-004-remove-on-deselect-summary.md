# Task 004 — Removal on deselect — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Dropping a pack in `extension_packs_set_request` runs `pi remove <installedSpec>` for entries Pi Studio installed unchanged, forgets their records, and reports `removed`, `kept`, failures with `action`. Only a `selection` sync with `autoSync` on removes anything; bootstrap and manual syncs never do; `core` never.
- Planner: pure `planRemovals`; shared `offeredStatus`; `settingsHasIdentity` exported. `installed` → removals; `user_modified` or present-but-never-offered → kept; every non-removed dropped entry has its `offered`/`failures` forgotten (so re-selecting does not read `user_removed`). Deprecated entries are skipped.
- Executor: removals before installs, same env and 180 s limit; success deletes the records and adds the redacted spec to `report.removed`; failure keeps `offered` and reports `action: "remove"` with `remove_failed` | `timeout` | `spawn_failed`; on a non-zero exit it re-reads `settings.json` and counts an absent identity as success; `outcome` is `noop` when nothing changed.
- Service/RPC: `setSelectedPacks` resolves to the dropped slugs; `sync(reason, dropped)`; a slug re-selected by a later queued request is filtered out.

## Files created / changed
| File | Change |
|---|---|
| `packages/server/src/extensions/sync-planner.ts`, `sync-executor.ts`, `extensions-service.ts`, `extensions-rpc.ts` | removal flow |
| `packages/server/src/extensions/*.test.ts` (planner, executor, service, rpc) | new removal tests |
| `packages/server/AGENTS.md` | layout, "additive" invariant, RPC paragraph, removal invariants |
| `packages/protocol/src/messages.ts` | doc comment of `kept` corrected (orchestrator) |

## Findings (the task's TODO(verify))
Probe on a scratch dir with the bundled pi 1.4.0 and `git:github.com/avatsaev/pi-molagent`, no network: `pi remove` of an absent package prints `No matching package found for …` and exits 1 (again on a second run); present in `settings.json` with the folder absent: exit 0 and the entry is dropped; a pinned or object-form entry is removed by the unpinned spec, exit 0. So it accepts the exact spec `pi install` got and matches by identity; the absent case is handled by the settings re-read. `skills_changed`: the extensions service does not fire it; `ResourceService`'s `settings.json` watcher already turns a `pi remove` into `skills_changed("external")` once a `skills_*` RPC has started it (recorded in `AGENTS.md`; not checked live).

## Build & test results
`npx tsc -b packages/server` and `packages/cli` ok; `npx vitest run packages/server/src/extensions`: 9 files, 138 passed; `packages/cli/src/extensions-commands.test.ts` + `packages/server/src/daemon/bootstrap.test.ts`: 68 passed; oxlint clean.

## Acceptance criteria
- [x] Drop `science` with pi-molagent installed: one `pi remove`, record gone, `removed` names it, list `not_selected`
- [x] A hand-changed entry is kept and reported
- [x] A failing remove is reported with `action: "remove"`; entry reads `left_installed`
- [x] Re-selecting after a removal installs again
- [x] `autoSync` off: drop persists, nothing spawned
- [x] Bootstrap and manual syncs never remove
- [ ] (live) `science` on installs and off removes against a real daemon with network: carried into 160/t004

## Follow-ups / TODO(verify)
A failed remove keeps its `failures[identity]`; a later re-select shows `installed` with the old `lastError` (planner `attachLastErrors` could limit it to statuses where it applies). The CLI report printer ignores `removed`/`kept`/`action`: 159/t006.

## Wave gate
Wave 3 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 355 files / 5290 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
