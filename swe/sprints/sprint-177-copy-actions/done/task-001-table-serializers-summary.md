# Task 001 — Pure `tableToMarkdown` / `tableToCsv` — Summary

- **Sprint:** sprints/sprint-177-copy-actions
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`table-copy.ts`: `tableToMarkdown`, `tableToCsv` over the hast table node. Confirmed: react-markdown passes the hast `<table>` element as `node` to a `table` component (closes the spec TODO). Markdown writes formatting back as Markdown syntax; CSV is RFC 4180.

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/timeline/table-copy.ts` | created |
| `packages/workbench/src/timeline/table-copy.test.ts` | added tests (19) |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by 19 tests; criteria that need a browser are checked in the sprint's live-check task.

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
