# Task 003 — Describe: every pack, off statuses, `syncInProgress`

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/server (extensions)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002

## Goal
`extension_packs_list_response` and `_set_response` list every catalog pack, give an unselected pack's
entries `not_selected` or `left_installed`, and say whether a sync is running.

## Context / why
`extension-packs-settings.md` E2, E3, E8. `describe()` lists only `core` and selected packs today, so a
panel cannot offer a pack that is off.

## Scope references
- `swe/features/extension-packs-settings.md` E2, E3, E8, § Public contract 2–3, § Behavior (`describe()`)
- `packages/server/src/extensions/extensions-service.ts` (`describe`, the `createLimiter(1)` mutex)
- `packages/server/src/extensions/sync-planner.ts` (`findByIdentity`), `wire.ts` (`toExtensionPackInfoList`)
- Tests: `extensions-service.test.ts`, `extensions-rpc.test.ts`, `packages/server/src/daemon/bootstrap.test.ts` (`:865-980`)

## What to build
- `describe()`: selected packs (and `core`) keep the planner's statuses; every other catalog pack is listed in catalog order with each entry `not_selected` (identity absent from Pi's `settings.json`) or `left_installed` (present).
- `syncInProgress`: true while the service's mutex is held (expose a flag on the limiter or count in-flight syncs).
- Wire mapping keeps redaction of `source`/`identity`.

## Out of scope
Removal (task-004); the broadcast (task-005).

## Acceptance criteria
- [ ] With nothing selected, the list holds `core` and `science`, pi-molagent `not_selected`; with pi-molagent present in `settings.json`, `left_installed`.
- [ ] A list answered while a sync holds the mutex has `syncInProgress: true`; otherwise false.
- [ ] Existing assertions that assumed only selected packs are updated to the new contract.

## Test / verification plan
- `npm run build:server`
- `npx vitest run packages/server/src/extensions packages/server/src/daemon/bootstrap.test.ts`
