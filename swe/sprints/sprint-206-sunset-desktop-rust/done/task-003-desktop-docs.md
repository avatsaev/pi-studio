# Task 003 — Desktop docs say what the app does now

- **Sprint:** sprints/sprint-206-sunset-desktop-rust
- **Status:** done
- **Type:** docs
- **Area:** desktop docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
README, AGENTS and `docs/` describe local, direct and SSH entries only.

## Scope references
- `desktop/README.md`, `desktop/AGENTS.md`, `desktop/ATTRIBUTION.md`
- `desktop/docs/{architecture,control-protocol,development,platform-checks}.md`
- `swe/features/desktop-usage-data.md` (event fields)
- `changes/`

## What to build
- Rewrite current-state text; dated live-check results stay as history with one line saying the relay was removed.
- Changelog fragment (`removed`, `desktop`).

## Acceptance criteria
- [x] No current-state sentence says the app has a relay entry.

## Test / verification plan
- `node --test 'scripts/release/*-test.mjs'`.
