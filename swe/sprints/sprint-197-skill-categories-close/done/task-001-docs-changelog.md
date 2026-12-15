# Task 001 — Docs and changelog fragments

- **Sprint:** sprints/sprint-197-skill-categories-close
- **Status:** backlog
- **Type:** docs
- **Area:** repo docs, fern, changes
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-193/task-005, sprint-193/task-006, sprint-195/task-003, sprint-196/task-003

## Goal
Every document that describes skills, the science step or the curated statuses matches the code.

## Scope references
- Root `AGENTS.md` (RPC families table: the `skills_*` row gains `skills_set_categories_request`, `skillCategories`,
  the reconcile; the `extension_packs_*` row: a `skills`-only filter stays installed)
- `README.md`, `packages/workbench/README.md`, `packages/workbench/AGENTS.md`, `packages/server/AGENTS.md`
  (whatever earlier tasks did not already update)
- `fern/pages/quickstart.mdx` and the Settings/skills pages that mention the science step or skill switches
- `changes/README.md` (fragment format)

## What to build
- Doc updates above, in each doc's voice.
- Fragments: `changes/skill-categories.md` (`added`, `desktop, daemon`: Settings → Skills groups a package's skills
  into categories with one switch each; the onboarding asks scientists their research areas);
  `changes/curated-skill-switches.md` (`fixed`, `desktop, daemon`: switching a skill of a recommended package no
  longer marks it "Changed by you" or stops Remove pack from uninstalling it).

## Acceptance criteria
- [ ] `grep -rn "molagent:onboarding\|Your science work\|stop managing this package" README.md packages/*/README.md packages/*/AGENTS.md fern/pages AGENTS.md`
      finds nothing.
- [ ] `node --test 'scripts/release/*-test.mjs'` passes (fragment validation).

## Test / verification plan
- The grep above; `node --test 'scripts/release/*-test.mjs'`.
