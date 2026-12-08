# Task 001 — Favourites store and pure helpers — Summary

- **Sprint:** sprints/sprint-178-model-favourites
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`model-favourites-store.ts`: persisted per-device store (`pi-studio-model-favourites`) and helpers `toggleFavourite`, `moveFavourite`, `orderMenuOptions`, `nextFavourite`, `availableFavourites` (catalogue rows `{id, provider}`).

## Files created / changed
| File | Change |
|------|--------|
| `stores/model-favourites-store.ts` | created |
| `stores/model-favourites-store.test.ts` | added tests (14) |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by 14 tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> 0 errors (warnings only in other packages, pre-existing)
$ npx oxfmt <changed files>              -> clean
$ npx vitest run packages/workbench      -> 204 files, 2955 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
None.
