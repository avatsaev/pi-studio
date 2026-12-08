# Task 004 — Live check, docs, spec close — Summary

- **Sprint:** sprints/sprint-175-agent-status-line
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Live check of the status line in headless Chromium against the mock provider: `#tool slow` shows `Running npm test · 0:01` with `Esc Esc to stop`; one Esc shows `Press Esc again to stop`, the second cancelled the shell call and the turn went idle; `#ask` shows the amber `Waiting for your answer above` + Show (Show focuses a button inside the card, then Decline cleared the line); `/compact` shows `Compacting context · 0:00` in the same line with nothing under the card and the placeholder `esc esc stop`. Docs: workbench AGENTS.md (Agent status line invariant, layout entry, stale `TurnProgressBar` mentions), ui-library Announcer comment. Spec ticked. Screenshots are in `/tmp/composer-screens/` (not committed).

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/AGENTS.md` | docs |
| `packages/ui-library/src/primitives/Announcer.module.css` | comment |
| `swe/features/agent-status-line.md` | status + acceptance ticked |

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
Not run: `#stream reasoning`/Writing phrases live (unit-tested), reduced motion, a narrow pane, the desktop webview. Show focuses a button in the card, not the card itself.
