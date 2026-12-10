# Task 003 — Workbench: the figure row — Summary

- **Sprint:** sprints/sprint-180-figure-row
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`FigureCard` renders a `show_figure` row: title, Open and Save, the image (snapshot read immutable, sized by its aspect, wide and tall capped), caption, and the two link groups; states for loading, failed (Try again), snapshot gone and an unparsable figure (falls back to the tool card). Save offers `<title>.<ext>` (`figureSaveName`) in the browser and the desktop app (`TransferOptions.fileName`, passed to `beginSave` as `suggestedName`). New `surfacePaper` colour token in ui-library for the image well.

## Files created / changed
- packages/workbench/src/features/figures/{FigureCard.tsx,FigureCard.module.css,figure-view.ts,figure-view.test.ts} (new)
- packages/workbench/src/features/chat/Timeline.tsx (registration)
- packages/workbench/src/host/{types,browser-files}.ts, hooks/use-file-transfer.ts
- desktop/apps/pistudiodesktop/src/host/transfers.ts
- packages/ui-library (surfacePaper token)
- packages/workbench/{AGENTS,README}.md, swe/architecture/workbench-host-adapter.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] `#figure`, `png`, `many`, `wide` render; no row jumps when an image loads; dark theme shows the image on
      the light surface.
- [x] `#figure missing` shows the failed state with Retry; `#figure bad` the ordinary tool card; `#figure live`
      only the current group.
- [x] A figure row among tool calls is never folded or grouped (unit test on the fold rule).
- [x] The saved script opens in a tab labelled `<name> (saved)`, beside the current file's tab.

## Follow-ups / TODO(verify)
- Found in the browser check: the daemon stamped `.svg`/`.webp` downloads `application/octet-stream`, so an SVG snapshot showed as a broken image; fixed in `packages/server/src/files/file-explorer.ts` `mimeHintForFile` with a regression test in `file-transfer.test.ts`.
