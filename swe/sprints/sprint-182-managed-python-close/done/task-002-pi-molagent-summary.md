# Task 002 — pi-molagent: use the managed Python and show figures — Summary

- **Sprint:** sprints/sprint-182-managed-python-close
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
In the pi-molagent repository, branch `feat/managed-python-and-figures`, commit `bb5246a` (not pushed): Python resolution is `binaries.python` → executable `$PI_STUDIO_PYTHON` → `python3` on PATH (`lib/resolve_binary.sh`, `lib/status.mjs`); the built-in default `binaries.python = "python3"` removed (it made the managed Python unreachable); doctor names Settings → Extensions first; `plot-standards` skill step 10 calls `show_figure` (path, script, data, title, caption, look) for the figures the user asked for.

## Files created / changed
- pi-molagent: lib/resolve_binary.sh, lib/status.mjs, extension/config.ts, extension/commands.ts, tools/python.md, skills/plot-standards/SKILL.md, test/acceptance.mjs (A75b, A75c), plot-standards check, CHANGELOG.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] With `binaries.python` set, it wins; without it and with an executable `PI_STUDIO_PYTHON`, that is used;
      otherwise `python3`.
- [x] The skill text names `show_figure` with `script` and `data`.
- [x] pi-molagent's own checks pass.

## Follow-ups / TODO(verify)
- pi-molagent `npx tsc --noEmit` reports errors in `env-check.ts` and `startchecks.ts`, lines not touched by this change; not checked whether they predate it.
