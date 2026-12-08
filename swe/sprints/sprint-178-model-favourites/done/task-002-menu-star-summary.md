# Task 002 — Star toggle and Favourites section in ModelMenu — Summary

- **Sprint:** sprints/sprint-178-model-favourites
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Star toggle on every `ModelMenu` row and a `Favourites` section above provider groups (stored order, filtered by search, unavailable not listed; provider headers shown whenever Favourites is). Star click neither picks nor closes. Keyboard: the star is not Tab-reachable (Radix swallows Tab); `F` on a focused row toggles it (`aria-keyshortcuts="F"`).

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/ModelMenu.tsx`, `ModelMenu.module.css` | modified |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by task 001's helper tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 205 files, 2962 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Live check: star click does not pick/close; sticky header vs focused row. Docs should mention `F`.
