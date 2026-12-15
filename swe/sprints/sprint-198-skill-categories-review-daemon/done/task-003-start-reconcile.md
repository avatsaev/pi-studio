# Task 003 — The reconcile at start is its own call

- **Sprint:** sprints/sprint-198-skill-categories-review-daemon
- **Status:** done
- **Type:** refactor
- **Area:** packages/server (daemon bootstrap)
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-001

## Goal
The daemon reconciles category rules once at start by an explicit call, not as a side effect of the boot sync's
`onChanged("sync")` (K19).

## Context / why
Review finding 9: the start reconcile ran only because `ExtensionsService.sync()` notifies `sync` in a `finally`, even
when `autoSync` skips the pass. The spec said the opposite ("not when autoSync is false").

## Scope references
- `swe/features/skill-categories.md` K19, § Reconcile
- `packages/server/src/daemon/bootstrap.ts` (the fire-and-forget block after `listen()`, the `onChanged` lambda comment)
- `packages/server/src/daemon/bootstrap.test.ts` (`bootWithCategoryPackage`, "the boot sync completes the rules …")

## What to build
- After `listen()`, beside the boot sync kick-off: `void resourceService.reconcileCategories()` (production bootstrap
  only, where `resourceService` exists). Keep the reconcile after `sync`/`update` in `onChanged`; fix its comment
  (no longer "also the reconcile at start").
- Test: with `autoSync: false` and a sync that does not notify (or independent of it), a start completes the rules;
  rename the existing test to say "at start".

## Acceptance criteria
- [ ] The start reconcile test passes with `autoSync: false` and does not depend on the boot sync's notification.
- [ ] No reconcile runs on the dev daemon (no `ResourceService` there).

## Test / verification plan
- `npx vitest run packages/server/src/daemon/bootstrap.test.ts`.
