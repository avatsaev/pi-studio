# Task 005 — Mock provider: `#figure` recipes — Summary

- **Sprint:** sprints/sprint-179-figures-tool
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`figure-script.ts`: a pure parser, the help text and `figureScriptEvents(recipe, figuresDir, newCallId)` for
`#figure` (default), `live`, `png`, `many`, `wide`, `missing`, `bad` and `help`. Snapshots are written as
`<sha256>.<ext>` (the script copy as `<sha256>.py`) into a per-session temporary figures folder; each figure emits a
running then a completed `tool_call` (`kind: "tool"`, `name: "show_figure"`) whose `details.figure` follows
`figureDetailsSchema`. The PNG is generated in code (zlib and CRC); the SVG is a small line chart. The mock
provider dispatches `#figure` and emits the events after `turnDelayMs`. Written by a subagent
(MockFigureRecipes); reviewed and gated by the orchestrator.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/providers/mock/figure-script.ts` | created |
| `packages/server/src/agent/providers/mock/figure-script.test.ts` | added tests (21) |
| `packages/server/src/agent/providers/mock/mock-provider.ts` | modified (dispatch, `figuresDir`) |

## How it satisfies the scope
Spec § Mock provider (`#figure` recipes). No existing mock test needed a change.

## Build & test results
```
$ npx vitest run packages/server/src/agent/providers/mock/                    -> 10 files, 185 passed
$ npm run build:server / npm run typecheck                                    -> success
$ npx oxlint / oxfmt --check <changed files>                                  -> clean
$ npx vitest run packages/protocol packages/server/src/agent                  -> 82 files, 1348 passed (wave gate)
```

## Acceptance criteria
- [x] Each recipe's `details.figure` parses with `figureDetailsSchema`, except `bad` (`version: 2`; the schema
      accepts any number, so the test asserts the value directly).
- [x] `missing` names a snapshot that does not exist; `live` has `script` and no `scriptSnapshot`.
- [x] `many` emits three calls; `wide` a 4:1 and a 1:3 figure.

## Follow-ups / TODO(verify)
None.
