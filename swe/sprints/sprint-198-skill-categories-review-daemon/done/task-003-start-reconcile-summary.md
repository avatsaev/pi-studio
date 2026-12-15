# Summary — Task 003: The reconcile at start is its own call

- **Model:** orchestrator (opus).
- **Changed:** `bootstrap.ts`: `void resourceService.reconcileCategories()` after `listen()` beside the boot sync (queued behind it on the lock); `onChanged` comment no longer claims the start reconcile. Test renamed "a start with autoSync off completes …".
- **Verification (shared, after the last edit):** `npx tsc -b packages/server` clean; `npx vitest run packages/server/src/resources packages/server/src/daemon/bootstrap.test.ts` 11 files / 267 tests passed; oxfmt + oxlint clean on the 8 changed files; the real pi-molagent `catalog.json` (commit 8aaba1f) reads `ok` with 9 categories.
- **Acceptance:** ✓ (dev daemon has no ResourceService, unchanged).
