# Task 001 — Pure `deriveStatusLine` and phrase table — Summary

- **Sprint:** sprints/sprint-175-agent-status-line
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`status-line.ts`: `deriveStatusLine`, `formatElapsed`, `escStop` (3 s arm/stop step, `stoppable` flag added), types, `ESC_ARM_MS`. Phrase from the newest running row after the last user row; precedence waiting > compacting > working; `Searching` also matches tool names grep/find/glob/ls.

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/features/chat/status-line.ts` | created |
| `packages/workbench/src/features/chat/status-line.test.ts` | added tests (27) |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by 27 tests; criteria that need a browser are checked in the sprint's live-check task.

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
