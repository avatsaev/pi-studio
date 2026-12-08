# Task 002 — Shared copy button; code block header — Summary

- **Sprint:** sprints/sprint-177-copy-actions
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
`CopyButton` (text|getText, label, ariaLabel, variant bordered|ghost; `Copied` 1.5 s / `Copy failed`) and `CodeFrame` header (language + Copy, outside the scrolling pre). markdown.tsx overrides `pre`; code, mermaid, SVG and streaming blocks share the frame; SVG Source toggle moved into the header. Awaits live check.

## Files created / changed
| File | Change |
|------|--------|
| `timeline/CopyButton.tsx`, `CopyButton.module.css` | created |
| `timeline/markdown.tsx`, `markdown.module.css` | modified |
| `timeline/SvgBlock.tsx` | modified |

## How it satisfies the scope
See the task's acceptance criteria; unit-testable parts are proven by existing timeline tests pass (519); criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build:workbench                -> success (check-dist: ok)
$ npx tsc -b                             -> success
$ npm run lint                           -> 0 errors (warnings only in other packages, pre-existing)
$ npx oxfmt <changed files>              -> clean
$ npx vitest run packages/workbench      -> 204 files, 2955 tests passed (wave gate)
```

## Follow-ups / TODO(verify)
Live check: header styling, streaming caret, keyboard reach.
