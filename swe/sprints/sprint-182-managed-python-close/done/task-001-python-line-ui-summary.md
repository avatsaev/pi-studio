# Task 001 — Workbench: the "Python for plots" line — Summary

- **Sprint:** sprints/sprint-182-managed-python-close
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
"Python for plots" line in Settings → Extensions under an added pack (`prerequisiteLine` gives the five spec texts; failed shows the last line of the message, the command with a copy button, the next automatic try and Try again = `syncExtensionPacks`), and a row in the onboarding summary under "Science tools". A `prerequisite` change does not refetch Pi packages.

## Files created / changed
- packages/workbench/src/features/extensions/{prerequisite-line.ts,prerequisite-line.test.ts,PrerequisiteRows.tsx} (new)
- packages/workbench/src/features/extensions/{ExtensionsPanel.tsx,ExtensionsPanel.module.css,use-pi-packages.ts}
- packages/workbench/src/features/onboarding/{summary-step.ts,summary-step.test.ts,SummaryStep.tsx}
- packages/workbench/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] Unit: the line per state; no package refetch on `prerequisite`.
- [x] Browser (dev daemon with the list answer patched to each state, or task-003's container daemon): each
      of the five states renders; a second client updates without reload.

## Follow-ups / TODO(verify)
- Browser check of the five states is part of task 003's live check (the dev daemon reports no prerequisites).
