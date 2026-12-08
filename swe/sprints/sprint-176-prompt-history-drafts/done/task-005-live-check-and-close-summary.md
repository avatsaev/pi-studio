# Task 005 — Live check, docs, spec close — Summary

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Live check in headless Chromium: ArrowUp x3 from an empty composer recalled `#ask`, `#tool slow` (consecutive duplicate collapsed, stays on the oldest) and ArrowDown returned through `#ask` to the empty draft; a typed draft was in `localStorage` (`pi-studio-composer-drafts`) and back in the textarea after a reload; with the daemon stopped, sending put `this send will fail` back into the empty composer, the row showed `failed to send` with Copy, and a toast said `Couldn't send: socket closed`. Docs: workbench AGENTS.md (prompt history, drafts, failed-send invariant; stores in the layout). Spec ticked. Screenshots are in `/tmp/composer-screens/` (not committed).

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/AGENTS.md` | docs |
| `swe/features/composer-prompt-history.md` | status + acceptance ticked |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by the live run above and the unit tests of tasks 001-004; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build                          -> success
$ npm run typecheck                      -> success
$ npm run lint                           -> 0 errors (warnings in other packages, pre-existing)
$ npm run fmt:check                      -> clean
$ npm test                               -> 428 files, 6481 tests passed
Live: throwaway dev daemon (127.0.0.1:6791, temp home) + web-client dev server on 5173 (the dev daemon only allows that origin); headless Chromium 1280x820. The owner's daemon on 6767 was never touched.
```

## Follow-ups / TODO(verify)
Not run: desktop app restart, typing after recall (unit-tested), deleted-session draft removal (unit-tested), a refused steer live.
