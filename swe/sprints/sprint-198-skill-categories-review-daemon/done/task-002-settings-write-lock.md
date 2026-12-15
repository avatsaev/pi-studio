# Task 002 — One lock for every Pi settings write; Pi's own load error; one list build per switch

- **Sprint:** sprints/sprint-198-skill-categories-review-daemon
- **Status:** done
- **Type:** bugfix
- **Area:** packages/server (resources)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
Overlapping writes of Pi's `settings.json` never answer a false `settings_unreadable` and never interleave with each
other or with a `pi install`/`pi update` the daemon runs.

## Context / why
Review finding 1 (reproduced: two overlapping `setCategories` answered `settings_unreadable` in 2 of 17 pairs) and
finding 11. `buildCatalog` pre-reads `settings.json` with an async `readFile`, which can see Pi's non-atomic
`writeFileSync` half done. `setEnabled`/`setCategories` take no lock, so they can also interleave with the reconcile
and with a `pi install` child that rewrites `packages` from its own copy (K18).

## Scope references
- `swe/features/skill-categories.md` K18, K20, K23, § Storage algorithm, § Error handling (two writes at once)
- `packages/server/src/resources/resource-service.ts` (`setEnabled`, `setCategories`, `reconcileCategories`/`reconcileLocked`, `enqueueMutation`)
- `packages/server/src/resources/skill-catalog.ts` (`buildCatalog` pre-check)
- `packages/server/src/resources/resource-service.test.ts`

## What to build
- `setEnabled` and `setCategories` run their read-modify-write under `piPackagesLock` (still outside the FIFO queue,
  D21); the answer's re-list runs after the lock is released. Queued mutations already hold it (no nested acquire).
- `buildCatalog`: drop the async pre-read; after `openPiResources`, a global-scope `settings.drainErrors()` entry means
  `settings_unreadable` (Pi read the file under its own lock). Same check wherever a write path opens settings.
- `setCategories`: under the lock, open settings, find the entry, read only that package's manifest from its
  `installedPath` (task-001 helper), `planCategoryWrite`, write, flush; then one `loadResult` for the answer. No
  `buildCatalog` before the write.
- `reconcileLocked`: settings + `readManifests(listConfiguredPackages())` + `reconcileEntries`; no `buildCatalog`, no `resolve()`.
- `ResourceServiceResult` gains `message?: string`; `invalid_category` answers carry it.

## Out of scope
Excluding the sender from `skills_changed` (measured: one list build is 11–33 ms with 74 skills, not worth a session
parameter through the service).

## Acceptance criteria
- [ ] Regression test: 20 pairs of concurrent `setCategories` on one package, and a `setCategories` concurrent with `setEnabled` and `reconcileCategories`, all answer `ok` and every rule lands.
- [ ] A toggle issued while the lock is held by a fake long mutation resolves only after it (test with a held limiter).
- [ ] A truncated/invalid `settings.json` still answers `settings_unreadable` for list, toggle and category switch.
- [ ] `invalid_category` answer has `message` naming the id.
- [ ] Existing resource-service tests pass.

## Test / verification plan
- `npx vitest run packages/server/src/resources`, `npx tsc -b packages/server`.
