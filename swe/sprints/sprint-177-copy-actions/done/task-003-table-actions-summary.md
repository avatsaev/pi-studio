# Task 003 — Copy as Markdown / CSV on tables — Summary

- **Sprint:** sprints/sprint-177-copy-actions
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`TableBlock` as the `table` component: bar with `Copy as Markdown` / `Copy as CSV` above the table, horizontal scroll kept, skipped if `node` is undefined; used in normal and streaming renders.

## Files created / changed
| File | Change |
|------|--------|
| `timeline/TableBlock.tsx`, `TableBlock.module.css` | created |
| `timeline/markdown.tsx` | registers `table` |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by the serializers' tests (task 001); criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 205 files, 2962 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Table in a list and clipboard output in a spreadsheet: live check.
