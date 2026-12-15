# Summary — Task 004: pi-molagent categories list folders

- **Model:** anthropic/claude-sonnet-5-5 (high; started on fable, switched mid-run)
- **Commit:** `8aaba1f` on pi-molagent `skill-categories` (not pushed).
- **Changed:** `catalog.json` (`categories[].fields` → `folders`, the fields' folders in order; ids/labels/defaults/setup/top-level `fields` unchanged), `test/acceptance.mjs` (A55: segment allowlist, 1–16 folders, every folder is a `fields[].folder`, no folder in two categories, no `fields` key on a category; A84 reads `folders`), `CHANGELOG.md`, `README.md`.
- **Verification:** acceptance 255 passed / 0 failed; release 34 passed / 0 failed; `tsc --noEmit` 14 errors (15 before; not investigated, no new ones).
- **Acceptance:** all three ✓.
