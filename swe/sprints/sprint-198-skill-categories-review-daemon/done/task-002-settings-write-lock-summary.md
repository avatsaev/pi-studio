# Summary — Task 002: One lock for every Pi settings write

- **Model:** orchestrator (opus).
- **Changed:** `resource-service.ts`: `setEnabled` body (`setEnabledLocked`) and `setCategories` under `piPackagesLock`, re-list after release; `setCategories` opens settings + one manifest, plans, writes, then one `loadResult`; `reconcileLocked` reads settings + manifests only (no `buildCatalog`/`resolve()`); `ResourceServiceResult.message`; module `refusal()` helper. `skill-catalog.ts`: async pre-read removed; `globalSettingsUnreadable(settings)` (Pi's drained global load error).
- **Tests:** 20 rounds of overlapping `setCategories`×2 + `setEnabled` + `reconcileCategories`, all `ok` and all rules present; toggle and switch wait on a held lock; `invalid_category` `message`. Existing `settings_unreadable` tests still pass.
- **Note:** fixed during the run: `settings.getPackages()` returns a fresh array, so the "nothing moved" identity check holds one reference.
- **Verification (shared, after the last edit):** `npx tsc -b packages/server` clean; `npx vitest run packages/server/src/resources packages/server/src/daemon/bootstrap.test.ts` 11 files / 267 tests passed; oxfmt + oxlint clean on the 8 changed files; the real pi-molagent `catalog.json` (commit 8aaba1f) reads `ok` with 9 categories.
- **Acceptance:** all ✓.
