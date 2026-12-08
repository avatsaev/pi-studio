# Task 003 — ArrowUp/ArrowDown recall in the composer — Summary

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
ArrowUp/ArrowDown recall in the composer via `HistoryBrowse`, `stepHistory`, `escapeHistory` (new in `prompt-history.ts`); working text stashed; Esc while browsing restores it before the double-Esc rule; edits/send end browsing; menu/compacting/IME/modifiers take precedence; `autoResize` on text change. Deviation: once recalling, ArrowUp continues from anywhere on the first line, ArrowDown from the last line.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/prompt-history.ts`, `prompt-history.test.ts` | +10 tests |
| `features/chat/Composer.tsx` | modified |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by unit tests of the stepping helpers; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 206 files, 2985 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Real keyboard behaviour: live check (sprint-176/t005).
