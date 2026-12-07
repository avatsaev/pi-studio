# Task 002 — Catalog: `molagent` becomes `science`

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/server (extensions)
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** none

## Goal
The optional pack is `science` ("Science"), holding pi-molagent; `molagent` no longer exists.

## Context / why
Grill D8, `extension-packs-settings.md` E1 and § Public contract 1. The onboarding's "Scientist" selects
`science`. No alias (owner's no-compatibility rule): a stored `molagent` becomes an unknown slug.

## Scope references
- `swe/features/extension-packs-settings.md` E1, § Public contract 1, § Error handling (`molagent` rows)
- `packages/server/src/extensions/curated-packs.ts` (`:42-56`), `curated-packs.test.ts` (`:54-58`)

## What to build
- Slug `science`, title "Science", description "Scientific tools: pi-molagent (molecular simulation skills: OPLS-AA, LAMMPS, Gaussian)".
- Entry unchanged (`git:github.com/avatsaev/pi-molagent`, `addedIn` 0.0.130); drop the "private repository" comment; update the future-packs comment.
- Tests: selecting `science` adds the entry after `core`; `molagent` is reported as unknown.

## Out of scope
Statuses, removal, docs (task-003, task-004, s160/t004).

## Acceptance criteria
- [ ] `selectEntries(CURATED_PACKS, ["science"])` yields core's entries then pi-molagent; `["molagent"]` yields it in `unknownSlugs`.
- [ ] `checkCatalogInvariants` passes.

## Test / verification plan
- `npx vitest run packages/server/src/extensions/curated-packs.test.ts`

## Notes
Grep found the slug only here and in `swe/features/preinstalled-extensions.md` (already annotated by the scope).
