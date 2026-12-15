# Summary — Task 001: Skills presentation in one pass; package-off switches; error texts

- **Model:** anthropic/claude-sonnet-5-5 (high; started on fable, switched mid-run)
- **Changed:** `packages/workbench/src/features/skills/skills-presentation.ts` (+ test), `SkillsPanel.tsx`.
  `buildSkillGroups(skills, packages, query = "")` filters rows first, then builds groups/categories; `filterSkillGroups` and `CategoryRow.expandable` removed; `SkillGroup.categoriesLocked` (package off) disables switches with `PACKAGE_OFF_NOTE`; `KNOWN_ERROR_MESSAGES` gains `category_off`, `package_off`, `no_categories`. `CategorySection` prop `pending` → `switchDisabled`.
- **Verification:** `npx vitest run packages/workbench/src/features/skills` 68 passed; `npx tsc -b packages/workbench` clean; oxfmt/oxlint clean.
- **Acceptance:** search behaviour kept ✓; locked categories ✓; error texts ✓.
- **Docs:** drop `filterSkillGroups`/`expandable` from workbench AGENTS.md if present (s200/t001).
