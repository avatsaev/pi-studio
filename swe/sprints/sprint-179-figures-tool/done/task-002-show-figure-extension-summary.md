# Task 002 — Server: the built-in `show_figure` extension — Summary

- **Sprint:** sprints/sprint-179-figures-tool
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`builtin-extensions/figures.ts`: a Pi extension registering `show_figure` (`executionMode: "sequential"`) per the
spec. Image and script snapshots by streamed copy and SHA-256 into `<PI_STUDIO_FIGURES_DIR>/<agentId>/`; the look
(raster, vision model, known size, at most 40 megapixels, three per reply, reset on `turn_start`, `resizeImage`
to 1024 px / 128 KiB); the 500 MiB per-agent store limit with oldest-first removal (counted once per process);
`details.figure` per `figureDetailsSchema`. Registers nothing without both environment variables; the whole load
is in one try/catch. `createFiguresExtension({ storeLimitBytes })` and `FIGURE_STORE_LIMIT_BYTES` are exported for
tests. Written by a subagent (ShowFigureExtension); reviewed and gated by the orchestrator.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/providers/pi/builtin-extensions/figures.ts` | created |
| `packages/server/src/agent/providers/pi/builtin-extensions/figures.test.ts` | added tests (12) |

## How it satisfies the scope
Spec § The tool, § Behavior & algorithms → The tool, D3, D4, D9, D10, P1–P4, P9, P12, P15, P16, § Load safety
L1–L5, L11–L13. Deviations: a size reads `(800×600, 133 B)` (B, KiB or MiB); the title falls back to the file name
when empty; BMP, which Pi detects, is refused as "not an accepted type" (the schema's `mimeType` enum has no BMP).

## Build & test results
```
$ npx vitest run packages/server/src/agent/providers/pi/builtin-extensions/   -> 12 passed
$ npm run build:server                                                        -> success
$ npm run typecheck                                                           -> success
$ npm run lint                                                                -> 0 errors; warnings only in other packages (pre-existing)
$ npx oxlint / oxfmt --check <changed files>                                  -> clean
$ npx vitest run packages/protocol packages/server/src/agent                  -> 82 files, 1348 passed (wave gate)
```

## Acceptance criteria
- [x] Snapshot bytes equal the source; `<sha256>.<ext>`; the same bytes store no new file and refresh the mtime.
- [x] Script copied with its extension; 2 MiB script not copied; the data file never opened (a `chmod 000` file).
- [x] Look for a vision model; none for a text model, `look: false`, an SVG, a 15000×15000 image (no decode), a
      resize that throws; result text the same.
- [x] 40 calls after one `turn_start`: three looks, 37 "Not looked at"; reset on the next `turn_start`;
      `look: false` and failed resizes do not count.
- [x] Store under its limit with the newest present (limit lowered to 1000 bytes in the test, not 600 MiB).
- [x] Missing file, 21 MiB PNG, PDF throw with a message naming the cause; no temporary file left.
- [x] Nothing registered without the two variables; a throwing load registers nothing.

## Follow-ups / TODO(verify)
- Answered from Pi 1.8.0's code (`pi-agent-core/dist/agent-loop.js`), not run live: `executionMode: "sequential"`
  serialises the whole batch when any call in an assistant message is sequential (line 374), so it also holds
  against other tools' calls; `turn_start` is emitted at the start of each turn (lines 56, 74, 118), before the
  model request and so before that response's tool calls. Live confirmation in s180/t005.
- `ctx.model.input` for a custom OpenAI-compatible provider row: not seen; the code treats an absent or text-only
  list as "no look". s180/t005.
