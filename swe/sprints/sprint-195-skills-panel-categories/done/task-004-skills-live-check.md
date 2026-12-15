# Task 004 — Live check: Settings → Skills with categories against a real daemon

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Status:** done
- **Type:** test
- **Area:** server + workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003, sprint-193/task-004, sprint-193/task-005, sprint-193/task-006, sprint-194/task-001

## Goal
Spec acceptance 2–10 seen on a real daemon with real Pi.

## Scope references
- `swe/features/skill-categories.md` § Acceptance criteria 2–10
- root `AGENTS.md` (production daemon `npm start`; `PI_STUDIO_HOME`/`HOME` set per command, never exported)
- `swe/av-swe.config.json` `gateNotes.liveChecks`

## What to build
Nothing permanent. Run, with a scratch `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` and another port:
1. `npm start`-style daemon; `pi install` the `../pi-molagent` working tree (branch from sprint 194) as a local
   package into the scratch Pi home; open the web client or the desktop app against it.
2. Check the panel's states (Core locked, defaults on, Quantum off shows "18 skills", an empty category on shows
   "No skills yet."), the written `settings.json` after each switch, a per-skill `+`/`-` interplay (K6), all-on
   collapse (K7), `category_off` refusal (curl or SDK script), package off/on in Settings → Extensions keeps the
   rules (K14), a new agent session without the Gaussian skills while MolAgent's extension still loads.
3. Curated status (K8): repeat with the scratch daemon's `science` pack installed from GitHub (current pi-molagent
   `main`, no catalog) plus a per-skill toggle: Settings → Extensions still reads "Installed", no popup, Remove pack
   uninstalls it.
4. Screenshots of the panel for the summary; record results in `packages/server/docs/skill-categories-live-results.md`.

## Acceptance criteria
- [ ] Each observed criterion recorded with date; anything not seen named as such.

## Test / verification plan
- The run above; no test files added.
