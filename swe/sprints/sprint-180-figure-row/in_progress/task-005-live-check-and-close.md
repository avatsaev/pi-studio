# Task 005 — Figures: live check against a real Pi; documents; spec close

- **Sprint:** sprints/sprint-180-figure-row
- **Status:** in_progress
- **Type:** test
- **Area:** server, workbench, desktop webview, docs, swe
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003, task-004, sprint-179/task-003, sprint-179/task-004

## Goal
Figures are seen working end to end with a real Pi and Matplotlib, in the browser and the desktop webview, and
every document says what was built.

## Scope references
- `swe/features/timeline-figures.md` § Acceptance criteria, § TODO(verify), § Load safety
- `swe/av-swe.config.json` § `gateNotes.liveChecks`

## What to build
- In a throwaway `PI_STUDIO_HOME` and port, never the owner's daemon, a real Pi session:
  - a Matplotlib plot made, shown, restyled and shown again (the first row keeps the first image);
  - the look caught by a vision model; a text-only model;
  - forty figures in one message (three looks, sequential calls);
  - a daemon restart (rows rebuild); an agent delete (folder gone);
  - the compiled binary (`npm run build:binary`) running one look.
- Load checks: process count before and after a figure turn; 200 figure rows scrolled (at most two downloads,
  cancels seen in the daemon log).
- Desktop webview (Linux) against the same throwaway daemon.
- Results in `packages/server/docs/timeline-figures-live-results.md`, with the TODO(verify) answers.
- Documents:
  - root `AGENTS.md`: the built-in extension under § Agent provider model, `figures/` under § Persistence;
  - `packages/server/AGENTS.md`, `packages/workbench/AGENTS.md`;
  - `README.md` and `fern/` where chat features are listed;
  - spec status, `swe/MAIN-SCOPE.md` row, PLAN.md coverage row → built.

## Acceptance criteria
- [ ] Every § Acceptance criterion of the spec seen or explicitly marked not seen.
- [ ] Full gates once: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check`,
      and `cd desktop && cargo fmt --all && cargo xtask ci`.

## Test / verification plan
- The live checks above; the full gates once at sprint end.
