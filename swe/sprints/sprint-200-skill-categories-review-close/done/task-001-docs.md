# Task 001 — Docs follow the review changes

- **Sprint:** sprints/sprint-200-skill-categories-review-close
- **Status:** done
- **Type:** docs
- **Area:** repo docs
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** sprint-198/task-001, sprint-198/task-002, sprint-198/task-003, sprint-199/task-001, sprint-199/task-002, sprint-199/task-003

## Goal
Docs state the K17–K23 behaviour and nothing contradicts it.

## Scope references
- Root `AGENTS.md` (`skills_*` row, the "one daemon-wide lock" claim in `extension_packs_*`), `packages/server/AGENTS.md`
  (resources layout lines for `skill-categories.ts`/`skill-catalog.ts`, the lock invariant, the start reconcile),
  `packages/workbench/AGENTS.md` (skills presentation API), `swe/architecture/pi-resource-management.md` (D21 note),
  `changes/skill-categories.md` (unreleased fragment: still accurate?)

## Acceptance criteria
- [ ] `grep -rn "SkillCatalog\|filterSkillGroups\|CatalogIo\|modification time" AGENTS.md packages/*/AGENTS.md swe/architecture` finds nothing stale.
- [ ] `node --test 'scripts/release/*-test.mjs'` passes.
