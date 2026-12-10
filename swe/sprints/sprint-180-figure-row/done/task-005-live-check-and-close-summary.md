# Task 005 — Live check and close — Summary

- **Sprint:** sprints/sprint-180-figure-row
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
Live check against a real bundled Pi 1.8.0 and Claude Sonnet 5.5 on a throwaway daemon (`:6791`, Science pack
selected, managed Python installed in 3.4 s), the dev daemon's `#figure` recipes (`:6790`) and the compiled binary
(`:6793`), all through the workbench in headless Chromium. Results and the criterion-by-criterion table are in
`packages/server/docs/timeline-figures-live-results.md`. Documents updated: root `AGENTS.md` (built-in extension,
`figures/` and `python/` in the persistence layout, `PI_STUDIO_MANAGED_PYTHON`, prerequisites in the extension packs
bullet), `README.md` (Plots in the chat), `fern/pages/configuration/daemon.mdx`, `docker/README.md`, spec status,
`swe/MAIN-SCOPE.md` row, PLAN.md coverage row and open question.

## Files created / changed
- packages/server/docs/timeline-figures-live-results.md (new)
- packages/server/src/files/file-explorer.ts, file-transfer.test.ts (SVG/WebP MIME types; committed with t003)
- AGENTS.md, README.md, fern/pages/configuration/daemon.mdx, docker/README.md
- swe/features/timeline-figures.md, swe/MAIN-SCOPE.md, swe/sprints/PLAN.md

## Build & test results
Full gates run once at the end of sprints 180–182 (see the sprint 182 task 003 summary).

## Acceptance criteria
- [x] Every § Acceptance criterion of the spec seen or explicitly marked not seen (results table).
- [x] Full gates once (run at the close of sprint 182, same tree).

## Follow-ups / TODO(verify)
- Not seen: the desktop webview, a text-only model, the next-message look reset live, a Pi process count before and
  after a figure turn.
- Spec TODO(verify) still open: Pi with `-e` on a throwing file, Pi's `images.*` settings, `ctx.model.input` for a
  custom provider.
- Do not copy OAuth credentials into a throwaway Pi home (a refresh would rotate the owner's token); this run's
  refresh was refused and nothing changed.
