# Summary — Task 002: One optimistic-mutation helper

- **Model:** anthropic/claude-sonnet-5-5 (high; started on fable, switched mid-run)
- **Changed:** `packages/workbench/src/features/skills/use-skills.ts` — module-private `useOptimisticSkillsMutation(fallback)` (errors/pending maps, snapshot, patch, call, replace-on-success, rollback); `useSkillToggle` and `useSkillCategoryToggle` delegate to it; exported names and shapes unchanged.
- **Verification:** `npx tsc -b packages/workbench` clean; `npx vitest run packages/workbench/src/features/skills` 63 passed; oxfmt + oxlint clean on the file.
- **Acceptance:** existing tests pass unchanged ✓; no duplicated pending/error/rollback blocks ✓.
- **Docs:** none stale.
