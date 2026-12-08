# Task 004 — Failed send or steer puts the text back — Summary

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Failed send or steer refills an empty composer: pure `draftAfterFailure`, `failUserMessage(sessionId, clientMessageId, restoreText)`; `sendPrompt` takes `restoreText`; steer `{ok:false}` and rejection both restore. Restores the typed text (not the `Describe this image` fallback); a row the daemon already confirmed is not restored.

## Files created / changed
| File | Change |
|------|--------|
| `features/chat/composer-send.ts`, `composer-send.test.ts` | +7 tests |
| `features/chat/Composer.tsx` | modified |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by 7 unit tests; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> no findings in changed files
$ npx oxfmt --check <changed files>      -> clean
$ npx vitest run packages/workbench      -> 206 files, 2985 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
None.
