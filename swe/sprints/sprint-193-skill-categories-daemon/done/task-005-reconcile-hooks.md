# Task 005 — Reconcile after syncs, updates and at start; `skills_changed` after a sync

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** feature
- **Area:** server (daemon bootstrap, resources, extensions)
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-004

## Goal
A folder an update adds to a category that is off is switched off without user action, and an open Settings →
Skills follows installs as it already follows updates.

## Scope references
- `swe/features/skill-categories.md` K5, § Reconcile
- `packages/server/src/daemon/bootstrap.ts` (`ExtensionsService` `onChanged`, the boot sync, `piPackagesLock`)
- `packages/server/src/resources/resource-service.ts`

## What to build
- `ResourceService.reconcileCategories()`: for every package entry with a valid catalog, apply
  `reconcileCategoryRules`; write only entries that change (one `SettingsManager` write); broadcast
  `skills_changed("external")` only when something was written; never throws (logs).
- Call it after an ended extension sync or update (`onChanged` reasons `sync`, `update`) and once after the boot
  sync; run under the Pi packages lock so it never overlaps a `pi install`/`pi update`.
- Broadcast `skills_changed {reason:"external"}` after an ended sync too (today only after an update).
- `packages/server/AGENTS.md`: when the reconcile runs.

## Out of scope
Reconciling after a `pi update` run outside Pi Studio (documented gap).

## Acceptance criteria
- [ ] Test: a catalog gaining a folder in an off category gets its rule after a simulated `sync`/`update` change
      and at start; an on category gets nothing; nothing written when nothing changes.
- [ ] Test: a sync end broadcasts `skills_changed` once.

## Test / verification plan
- `npx vitest run packages/server/src/resources packages/server/src/daemon/bootstrap` (the relevant files)
- `npm run build:server`
