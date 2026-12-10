# Task 002 — pi-molagent: use the managed Python and show figures

- **Sprint:** sprints/sprint-182-managed-python-close
- **Status:** backlog
- **Type:** feature
- **Area:** pi-molagent (separate repository, `~/DEV/avatsaev/pi-molagent`, its own release)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-179/task-003, sprint-181/task-005

## Goal
The Science pack finds the daemon's Python and its plotting skill shows each figure it builds.

## Context / why
The pack supplies the habit (timeline-figures D6) and finds Python through `PI_STUDIO_PYTHON` (managed-python
P5, D6). An older pack ignores the variable; a newer pack on plain Pi skips the figure step.

## Scope references
- `swe/features/managed-python.md` § pi-molagent, D6, § TODO(verify) (pi-molagent item)
- `swe/features/timeline-figures.md` § pi-molagent
- pi-molagent: `lib/resolve_binary.sh`, `extension/env-check.ts`, the doctor's advice,
  `packs/core/plots/plot-standards/SKILL.md`

## What to build
- Python resolution order in both `resolve_binary.sh` and `env-check.ts`: `binaries.python` when set, else
  `$PI_STUDIO_PYTHON` when that file is executable, else `python3` on `PATH`.
- The doctor names Settings → Extensions first for a missing Python package when `PI_STUDIO_PYTHON` is set.
- `plot-standards`: each build or restyle ends with `show_figure` for the figures the user asked about, `script`
  and `data` set to the figure folder's `<name>.py` and `data.csv`; after `rebuild_all.py` only those; where the
  tool does not exist, the step is skipped.
- On a branch of pi-molagent with its own tests passing. The release and its version are the owner's call; this
  task does not publish.

## Acceptance criteria
- [ ] With `binaries.python` set, it wins; without it and with an executable `PI_STUDIO_PYTHON`, that is used;
      otherwise `python3`.
- [ ] The skill text names `show_figure` with `script` and `data`.
- [ ] pi-molagent's own checks pass.

## Test / verification plan
- pi-molagent's test and lint commands (read its `package.json`).
- Used by task-003's live check: `plot-standards` builds and shows a figure on a host with no Python.
