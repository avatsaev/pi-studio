# Task 007 — Live check with real Pi in a browser and the desktop app; gates; spec close

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** test
- **Area:** throwaway daemon, web client and desktop window, swe
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-006

## Goal
Every acceptance criterion of the spec is seen working against a real Pi, the spec's TODO(verify) items are
answered, and all gates are green.

## Context / why
The queue sequences depend on Pi's event order and cancel timing, which the mock cannot prove (spec § TODO(verify)).

## Scope references
- `swe/features/steering-queue-controls.md` § Acceptance criteria, § TODO(verify), § Known limits
- Root `AGENTS.md` (daemon env vars; live-check rules in the project memory: per-command `HOME`/`PI_STUDIO_HOME`)

## What to build
- A throwaway daemon (`PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` in a temp dir, own port; copy only `api_key` entries
  into the throwaway Pi home, never OAuth), a turn held in a long bash tool call (`sleep 60`), two windows.
- Run every acceptance criterion, including: images on a queued message; the Stop-then-Send duplicate (finding 3)
  before and after; a `/skill:` steer (Pi's expanded form); Send now inside the bash call (time to cancel, S10);
  Send all now with three queued messages (the order the model receives them, and how many steps apart).
- Record results in `packages/server/docs/steering-controls-live-results.md` (what ran, what was seen, timings,
  what was not run).
- Gates: `npm run typecheck`, `npm run lint`, `npm run fmt:check`, `npm test`;
  `cd desktop && cargo fmt --all && cargo xtask ci` (the workbench changed).
- Close the spec: status line, tick the criteria, move answered TODO(verify) items into the text.

## Acceptance criteria
- [ ] Every spec criterion ticked with evidence in the results file, or left open with the reason.
- [ ] All gates green.

## Test / verification plan
- As above; screenshots of the row buttons and the merged composer in the results file.

## Notes
- Never the owner's own daemon or Pi home.
