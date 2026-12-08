# Task 001 — Pure prompt-history helpers — Summary

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`prompt-history.ts`: `historyEntries`, `nextHistoryIndex` (`null` = not browsing / leave browsing), `shouldEnterHistory(text, selStart, selEnd, key)`. Deviation: takes selStart/selEnd (task signature) not one caret.

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/features/chat/prompt-history.ts` | created |
| `packages/workbench/src/features/chat/prompt-history.test.ts` | added tests (11) |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by 11 tests; criteria that need a browser are checked in the sprint's live-check task.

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
