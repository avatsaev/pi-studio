# Task 006 — Curated planner: a `skills`-only filter stays `installed`

- **Sprint:** sprints/sprint-193-skill-categories-daemon
- **Status:** done
- **Type:** feature
- **Area:** server (extensions)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
Switching skills or categories of a curated package no longer reads "Changed by you", and Remove pack uninstalls
such a package again.

## Scope references
- `swe/features/skill-categories.md` K8, § Planner rule
- `swe/features/extension-packs-settings.md` (statuses table, E4/E5)
- `packages/server/src/extensions/sync-planner.ts` (`findByIdentity`, `offeredStatus`, `planSync`, `planRemovals`)
- `packages/server/src/extensions/sync-planner.test.ts`

## What to build
- `findByIdentity` also reports whether an object entry carries a filter key other than `skills`.
- `offeredStatus`: same source as `installedSpec` and (string form, or object with keys ⊆ `{source, skills}`) →
  `installed`; everything else unchanged (a package switched off, every type `[]`, stays `user_modified`).
- Update the file's header comment and `packages/server/AGENTS.md` where the `user_modified` rule is stated.

## Acceptance criteria
- [ ] Tests: `{source, skills:[…]}` → `installed`; `{source, extensions:[…]}` → `user_modified`; every type `[]` →
      `user_modified`; a repinned source → `user_modified`; `planRemovals` removes a `skills`-only entry and keeps
      a switched-off one.

## Test / verification plan
- `npx vitest run packages/server/src/extensions/sync-planner.test.ts packages/server/src/extensions`
- `npm run build:server`
