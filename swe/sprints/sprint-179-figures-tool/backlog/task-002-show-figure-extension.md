# Task 002 — Server: the built-in `show_figure` extension

- **Sprint:** sprints/sprint-179-figures-tool
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (Pi provider)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
A Pi extension file, compiled with the server package, that registers `show_figure`: it snapshots the image
and the script, optionally attaches a look for the model, and returns `details.figure`.

## Context / why
Only an extension can register a tool in Pi's RPC mode (D2). Everything this tool does runs inside the agent's
own Pi process, so it must be bounded: no process, streamed copies, one figure at a time, three looks per reply
(§ Load safety L1–L5, L11–L13).

## Scope references
- `swe/features/timeline-figures.md` § The tool (`show_figure`), § Behavior & algorithms → The tool, D3, D4,
  D9, D10, P1–P4, P9, P12, P15, P16, § Load safety, § Error handling & edge cases
- `node_modules/@earendil-works/pi-coding-agent/docs/extensions.md` (`registerTool`, `executionMode`,
  `turn_start`, `promptSnippet`, `promptGuidelines`, `ctx.model`, `resizeImage`,
  `detectSupportedImageMimeTypeFromFile`)
- New: `packages/server/src/agent/providers/pi/builtin-extensions/figures.ts` (+ `.test.ts`)

## What to build
- One file whose only imports are Node built-ins and what Pi supplies to extensions
  (`@earendil-works/pi-coding-agent`, `typebox`). Its whole load in one try/catch: a failure registers nothing
  and never ends the Pi process (L11).
- Registers nothing unless `PI_STUDIO_FIGURES_DIR` and `PI_STUDIO_AGENT_ID` are set (P9).
- `show_figure` with parameters `path`, `title?`, `caption?`, `script?`, `data?`, `look?` (default true), label
  "Show figure", `executionMode: "sequential"`, the prompt snippet and guidelines of the spec (including "at most
  three figures per reply").
- `execute` exactly as the spec's pseudo-code:
  - type from content (raster) or `.svg` with an `<svg>` element in the first 4 KiB; 20 MiB (raster) / 5 MiB
    (SVG) limits; width and height from the first 64 KiB;
  - streamed copy and SHA-256 into `<FIGURES_DIR>/<agentId>/`, rename, or reuse an existing file and touch
    its modification time;
  - the script copy (≤ 1 MiB, own extension; any failure: no copy, no error); `data` never opened;
  - the 500 MiB per-agent total, counted once per process, oldest file removed first, never one of this call;
  - look: raster, model accepts images, size known, ≤ 40 megapixels, fewer than three looks attached since the
    last `turn_start`; `resizeImage` to 1024 px / 128 KiB; null or throw = no look; only an attached look counts;
  - result text with " Not looked at: three looks per reply." when the limit left it out; `details.figure`;
  - errors (missing file, not a regular file, too large, unknown type, write failure) throw with a message
    saying what to do; the temporary file is removed on any error.
- Tests against a temporary folder with a fake `pi` API and fake context; every result's `details` parsed with
  `figureDetailsSchema`.

## Out of scope
Passing `-e` and the environment (task-003); deletion and the sweep (task-004).

## Acceptance criteria
- [ ] Snapshot bytes equal the source; name is `<sha256>.<ext>`; a second show of the same bytes stores no new
      file and refreshes the modification time.
- [ ] Script copied with its extension; a 2 MiB script is not copied and the call succeeds; the data file is
      never opened (asserted with a file the test cannot read).
- [ ] Look attached for a vision model; none for a text model, `look: false`, an SVG, a 15000×15000 image (no
      decode), or a resize that throws; the result text is the same in those cases.
- [ ] Forty calls after one `turn_start` attach three looks; the other 37 carry the "Not looked at" sentence;
      after the next `turn_start` the count is zero again; `look: false` calls do not count.
- [ ] At 600 MiB of distinct images the folder is under 500 MiB and holds the newest.
- [ ] Missing file, 21 MiB PNG and a PDF each throw with a message naming the cause; no temporary file is left.
- [ ] Without the two environment variables nothing is registered; a load that throws registers nothing.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/builtin-extensions/`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.

## Notes
- TODO(verify) inherited: `executionMode: "sequential"` scope; `turn_start` arrives before a response's tool
  calls; `ctx.model.input` for a custom OpenAI-compatible provider. Record what the tests and the code of Pi
  1.8.0 show in the summary.
