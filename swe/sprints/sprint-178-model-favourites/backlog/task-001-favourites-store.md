# Task 001 — Favourites store and pure helpers

- **Sprint:** sprints/sprint-178-model-favourites
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Per-device ordered favourites with the helpers the menu, Settings and shortcut share.

## Scope references
- `swe/features/model-favourites.md` § Public contract (identity, storage, helpers), § Error handling
- `packages/workbench/src/stores/model-favourites-store.ts` + `.test.ts` (new)

## What to build
- Key `pi-studio-model-favourites`, `{version:1, favourites:[{provider, modelId}]}`; bad shape → empty, logged once.
- `toggleFavourite`, `moveFavourite`, `orderMenuOptions`, `nextFavourite` (wraps; current not in list → first/last), `availableFavourites`.

## Out of scope
- UI.

## Acceptance criteria
- [ ] Unit tests for every helper, including the same id under two providers.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
