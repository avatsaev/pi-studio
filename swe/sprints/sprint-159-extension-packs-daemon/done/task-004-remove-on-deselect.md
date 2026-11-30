# Task 004 — Removal: an explicit deselection uninstalls what Pi Studio installed

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/server (extensions)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003

## Goal
An `extension_packs_set_request` that drops a selected pack, with `autoSync` on, runs `pi remove` for that
pack's entries Pi Studio installed unchanged, forgets their records, and reports removed, kept and failed.

## Context / why
Grill D22, P14; `extension-packs-settings.md` E4–E7. Settles the "Open decision" of
`preinstalled-extensions.md` (`:168-177`), whose candidate resolution this is.

## Scope references
- `swe/features/extension-packs-settings.md` E4–E7, § Behavior (`set`, `sync`), § Error handling
- `packages/server/src/extensions/extensions-service.ts` (`setSelectedPacks`, `sync`, `runSync`, `recordLastSync`)
- `packages/server/src/extensions/sync-executor.ts` (`InstallSpawn`, `piSpawnEnv`, `INSTALL_TIMEOUT_MS`, `classify`)
- `packages/server/src/extensions/extensions-state.ts` (`offered`, `failures`), `sync-planner.ts`
- `packages/server/src/extensions/extensions-rpc.ts` (the set handler), `wire.ts` (report mapping)
- `packages/server/src/resources/resource-service.ts` (`removePackage`, for how `pi remove` is spawned there)

## What to build
- `set(packs)` computes `dropped = previous − packs − core` and passes it to `sync("selection", dropped)`.
- Only for trigger `selection` and `autoSync` on: for each dropped entry, by the planner's rules —
  `installed` → spawn `pi remove <offered.installedSpec>` (same env, 180 s); `user_modified` → `report.kept`;
  others → nothing. Removals run before installs, under the same mutex.
- On a successful remove: delete `offered[identity]` and `failures[identity]`, add the redacted source to
  `report.removed`. On failure: keep `offered`, add a failure with `action: "remove"` and reason
  `remove_failed` | `timeout` | `spawn_failed` (redacted message, as installs do).
- Every other dropped entry: delete its `offered`/`failures` records so re-selecting installs again.
- Bootstrap and manual syncs never remove; `core` is never removed.

## Out of scope
The broadcast (task-005); the CLI output (task-006).

## Acceptance criteria
- [ ] Drop `science` with pi-molagent `installed`: one `pi remove` with the installed spec; the record is gone; `report.removed` names it; the list shows `not_selected`.
- [ ] A hand-changed entry is not removed and appears in `report.kept`.
- [ ] A failing remove (fake spawn) is reported with `action: "remove"` and the entry reads `left_installed`.
- [ ] Re-selecting after a removal installs again (not `user_removed`).
- [ ] With `autoSync` off: the drop persists, nothing is spawned.
- [ ] Bootstrap and manual syncs never spawn `remove`.

## Test / verification plan
- `npm run build:server`
- `npx vitest run packages/server/src/extensions`
- Once, by hand on a scratch `PI_STUDIO_HOME` with network: `pi remove <git spec>` of an absent package — record its exit code in the summary (TODO below).

## Notes
TODO(verify) from the spec: `pi remove` semantics for a git source already absent, and whether it takes the
exact spec `pi install` got. If an absent package exits non-zero, treat "absent from `settings.json` after
the spawn" as success. TODO(verify): whether Settings → Skills should also hear `skills_changed` after a
removal — decide here and record it in the summary.
