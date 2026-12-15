# Task 001 — Docs and changelog fragments — Summary

- **Completed:** 2026-12-15
- **Status:** done

Root `AGENTS.md` (`skills_*` row: categories, `skills_set_categories_request`, `category_off`, the reconcile; `extension_packs_*` row: a `skills`-only filter stays installed, Remove pack drops the rules), `packages/workbench/AGENTS.md` (the curated-confirm invariant replaced; `requiresCuratedConfirm` removed from the file tree), `fern/pages/quickstart.mdx` and `README.md` (the research-interests step and Settings → Skills). Fragments `changes/skill-categories.md` (added) and `changes/curated-skill-switches.md` (fixed), both `desktop, daemon`. The workbench, server, client and protocol AGENTS/READMEs were updated by the earlier tasks.

Checked: the task's grep finds nothing; `node --test 'scripts/release/*-test.mjs'` 37 pass. `changelog.mjs check` could not run on the untracked files (it diffs against a base); the fragments follow the format of `changes/README.md`. The README's "32 skills" was not changed beyond the sentence about the onboarding (the catalog now shows 35 skills in all; owner to confirm the wording).
