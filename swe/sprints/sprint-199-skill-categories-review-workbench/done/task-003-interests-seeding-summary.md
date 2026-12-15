# Summary — Task 003: Onboarding ticks follow the daemon's current choice

- **Model:** anthropic/claude-sonnet-5-5 (high; started on fable, switched mid-run)
- **Changed:** `packages/workbench/src/features/onboarding/interests-step.ts` (+ test): `InterestsCategory.enabled`; `initialTicks` per package uses current states when any non-`always` category is off, else defaults; `groupOf` skips a package with `enabled === false`.
- **Verification:** `npx tsc -b packages/workbench` clean; `npx vitest run packages/workbench/src/features/onboarding` 275 passed; oxfmt + oxlint clean.
- **Acceptance:** fresh → defaults ✓; one off → current states ✓; switched off → not listed / step skipped ✓.
- **Docs:** check `packages/workbench/AGENTS.md` interests-step line in s200/t001 (R5/R6 already amended).
