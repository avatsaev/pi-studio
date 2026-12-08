# Task 005 — Live check (browser and desktop), docs, spec close — Summary

- **Sprint:** sprints/sprint-177-copy-actions
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Live check in headless Chromium: the code block header shows `ts` + Copy; the table bar shows Copy as Markdown / Copy as CSV; clipboard after Copy as Markdown was `| Case | Before | After |\n| :--- | ---: | ---: |\n…| a \\| b split | 3 ms | 3 ms |`, after Copy as CSV `Case,Before,After\n…`; Copy on the code block gave exactly the source (no fences); assistant and user rows copied their own text; `Copied` state seen. Docs: workbench AGENTS.md (Copy actions invariant, mermaid/SVG renderer names). Spec ticked. Screenshots are in `/tmp/composer-screens/` (not committed).

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/AGENTS.md` | docs |
| `swe/features/timeline-copy-actions.md` | status + acceptance ticked |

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
Not run: the desktop webview, a non-secure (LAN) origin for the clipboard fallback, a spreadsheet paste, keyboard reach and hover reveal (headless Chromium reports no hover, so the row buttons showed permanently there), a table inside a list.
