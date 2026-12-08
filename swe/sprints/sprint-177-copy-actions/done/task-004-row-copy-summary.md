# Task 004 — Copy on assistant and user rows — Summary

- **Sprint:** sprints/sprint-177-copy-actions
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Copy on assistant rows (`Copy message`, top-right of the meta line) and user rows (before Fork); hover and focus-within reveal; persistent on a failed user row.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/rows/AssistantRow.tsx`, `UserRow.tsx` | modified |
| `features/chat/rows/RowShell.module.css` | `.copyAction`, `.copyActionPersistent` |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by typecheck and existing tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 205 files, 2962 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Live check: alignment on the right-aligned user row, spacing next to Fork.
