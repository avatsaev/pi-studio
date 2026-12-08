# Task 003 — Double-Esc stops a turn or compaction — Summary

- **Sprint:** sprints/sprint-175-agent-status-line
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Double Esc: `stopArmedUntil` state in `Composer` feeds `StatusLine`; first Esc arms for 3 s, second calls `handleStop` (interrupt / `cancelCompaction`), same rule running and compacting; slash menu Esc only closes it; IME composition ignored; placeholder now `esc esc stop`; `.panel` rule removed from ChatPanel.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/Composer.tsx` | modified |
| `features/chat/ChatPanel.tsx`, `ChatPanel.module.css` | modified |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by `status-line.test.ts` (escStop); criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 206 files, 2985 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Wiring and visible hint: live check (sprint-175/t004).
