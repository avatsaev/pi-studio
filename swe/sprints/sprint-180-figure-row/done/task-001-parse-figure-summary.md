# Task 001 — Workbench: `parseFigure` and the link groups (pure) — Summary

- **Sprint:** sprints/sprint-180-figure-row
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`parseFigure(row)` and `figureLinks(figure)` in `packages/workbench/src/features/figures/figure-details.ts`: recognition fails closed (running, failed, canceled, other tool, non-`tool` kind, `detailsCut`, missing details, `version: 2`, schema rejects → `null`); links split into "Saved with the figure" (script copy, named after `script`) and "Current files" (Script, Data, Source). Exports `FIGURE_TOOL_NAME`, `CURRENT_FILES_TOOLTIP`.

## Files created / changed
- packages/workbench/src/features/figures/figure-details.ts (new)
- packages/workbench/src/features/figures/figure-details.test.ts (new, 15 tests)
- packages/workbench/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] `null` for: running, failed, another tool name, `detailsCut`, missing `details`, `version: 2`, a shape
      the schema rejects.
- [x] The groups with and without `scriptSnapshot`, without `script`, without `data`.

## Follow-ups / TODO(verify)
- None.
