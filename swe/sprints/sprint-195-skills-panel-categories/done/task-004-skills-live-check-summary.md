# Task 004 — Live check: Settings → Skills with categories against a real daemon — Summary

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was run
A production daemon (`packages/server/dist/daemon/main.js`, scratch `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME`, port 6790, real Pi 1.9.1) with the real pi-molagent working tree (branch `skill-categories`) as a local package; an SDK script for the contract, and the web-client dev server (Vite, `/daemon-ws` proxy, Chromium) for the panel. Full results: `packages/server/docs/skill-categories-live-results.md`.

## Seen
Acceptance 1, 2 (filter written; 0/18 Gaussian skills enabled in Pi's own list), 4, 5 (the per-skill `-` survived off/on), 6 (all on → bare source string), 9 (list shape) and 10 (panel renders as specified: Core locked with "9 skills", switches, "18 skills" and no arrow for the off Quantum row, 8 Molecular dynamics skills with `merge-data` off, "No skills yet." for the expanded empty Monte Carlo, other groups unchanged, footnote). UI switches wrote exactly the expected rules. `category_off`, `invalid_category`, repeat-request no-op also seen.

## Not seen
A new agent session without the Gaussian skills (Pi's resolve is proven by the P1–P6 test and pi-molagent's A270); acceptance 3 (a skill folder added later: covered by `category-filters.pi.test.ts` P4); 7 (curated "Installed"/Remove pack against a GitHub source: `sync-planner.test.ts` only); 8 (Extensions off/on); 11 (reconcile after a real update: unit-tested).

## Acceptance criteria
- [x] Each observed criterion recorded with the date; anything not seen named as such (above and in the results file).
