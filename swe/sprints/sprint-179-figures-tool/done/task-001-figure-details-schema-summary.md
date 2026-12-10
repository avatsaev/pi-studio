# Task 001 — Protocol: `figureDetailsSchema` — Summary

- **Sprint:** sprints/sprint-179-figures-tool
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`figureDetailsSchema` (and `figureSchema`, `FIGURE_MIME_TYPES`, the `Figure` and `FigureDetails` types) in
`@av-pi-studio/protocol`: the shape of `details.figure` of a completed `show_figure` call, with
`scriptSnapshot` (D10). `.passthrough()`; a `version` other than 1 parses, the workbench decides (s180/t001).
Exported from the package index.

## Files created / changed
| File | Change |
|------|--------|
| `packages/protocol/src/figure-details.ts` | created |
| `packages/protocol/src/figure-details.test.ts` | added tests (10) |
| `packages/protocol/src/index.ts` | modified (export) |
| `packages/protocol/AGENTS.md` | modified (source layout) |

## How it satisfies the scope
Spec § The tool (`show_figure`) → Result and P5. No wire message changes (D7, P11), so no fixture or
`CHANGELOG.md` entry.

## Build & test results
```
$ npx vitest run packages/protocol/src/figure-details.test.ts   -> 10 passed
$ npm run build:protocol                                         -> success
$ npx oxfmt / npx oxlint <changed files>                         -> clean
```
The full gates run once at the end of the sprint.

## Acceptance criteria
- [x] Accepts the full shape and one with only the required fields.
- [x] Tolerates unknown fields at both levels.
- [x] Rejects a missing `snapshot`, a `sha256` that is not 64 hex characters, and an unknown `mimeType`.

## Follow-ups / TODO(verify)
None.
