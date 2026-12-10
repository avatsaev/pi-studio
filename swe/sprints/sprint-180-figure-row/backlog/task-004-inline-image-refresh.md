# Task 004 — Workbench: inline images refresh when their file changes

- **Sprint:** sprints/sprint-180-figure-row
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench, host adapters; packages/server only if the check needs it
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** task-002

## Goal
An `![](plot.png)` on screen shows the new plot after a tool call rewrites the file, without downloading
unchanged images.

## Context / why
D8 and P14. Today the cache is keyed by path only, so a rebuilt plot stays stale. The check must cost no bytes
(L9): there is no path that downloads a file to find out whether it changed.

## Scope references
- `swe/features/timeline-figures.md` § Inline image refresh (D8), P14, L9, § TODO(verify) (the `length: 0`
  item)
- `packages/workbench/src/lib/inline-image-cache.ts`, `packages/workbench/src/hooks/agent-stream-events.ts`
  (the debounced files-changed signal), `packages/workbench/src/hooks/use-file-live-refresh.ts`
- `packages/workbench/src/host/types.ts` (`ViewableFile`, around line 400) and the browser and desktop hosts
- `packages/server/src/files/` (`file_download_request` with `length: 0`)
- `swe/features/inline-image-rendering.md` (reverses its "stale image is kept" row and its out-of-scope item)

## What to build
- First, check that `file_download_request` with `length: 0` and no `offset` answers `totalBytes` and
  `mtimeMs` and sends no data. If not, add that to the server with a test.
- `ViewableFile` gains `size` and `mtimeMs`; both hosts fill them; both can ask for size and time only.
- On the files-changed signal: for each non-immutable record shown on screen and not checked in the last 5 s,
  ask for size and time; equal: nothing; different: download, show, release the old URL; gone: keep the shown
  image. A host that cannot ask: no refresh. A record not on screen is checked when next shown.
- Update `swe/features/inline-image-rendering.md`'s two items.

## Acceptance criteria
- [ ] A rewritten `plot.png` updates within a second of the call's end, after one check and one download.
- [ ] 100 tool calls that do not touch the file download none of its bytes again.
- [ ] Immutable records (figures) are never checked.

## Test / verification plan
- `npx vitest run packages/workbench/src/lib/inline-image-cache.test.ts` (and the server file test if changed)
- Browser on the dev daemon: a mock turn that rewrites an image shown inline.
- Scoped `npx oxfmt` and `npx oxlint`; `npm run build:server` if the server changed.
