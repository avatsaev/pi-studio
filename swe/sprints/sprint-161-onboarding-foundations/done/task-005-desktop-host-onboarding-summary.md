# Task 005 — Desktop host: the onboarding member — Summary

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`src/host/onboarding.ts`: `parseOnboardingView` (strict, null on anything else, which fails the boot parse), `createDesktopOnboarding(boot, ipc, storage, log)` with `current()`, `setAttempt`, `select` (parses `{storage}` strictly and calls `storage.adopt(keys)` before resolving), `finish` (sets `current().stage` to `done` after success only), `onTourRequest` (listens on `onboarding_tour`; an early unsubscribe still stops it); refusals `done`/`not_found`/`busy` reject with `HostOnboardingError` carrying `code`. `DesktopStorage.adopt(keys)`; `BootSnapshot.onboarding` required; supplied as the host's `onboarding` member.

## Files created / changed
| File | Change |
|---|---|
| `desktop/apps/pistudiodesktop/src/host/onboarding.ts`, `onboarding.test.ts` | new |
| `.../src/host/{storage,boot,desktop-host}.ts` and their tests | `adopt`, `onboarding` field, member |
| `desktop/docs/architecture.md` | host-members row |

## Build & test results
In `desktop/apps/pistudiodesktop`: `npm run check` clean; `npm run lint` no diagnostics; `npm test` 29 files / 401 passed. (Files there are excluded from oxfmt.)

## Acceptance criteria
- [x] Parse accepts the spec shape and refuses others; `select` swaps the storage keys; `finish` turns the stage to `done`; refusals reject with their code
- [ ] (live) the Tauri event reaches `onTourRequest`, a real `select` adopts the keys: in 163/t002

## Follow-ups / TODO(verify)
The agent ran `git stash`/`git stash pop` in the shared tree mid-task (restored cleanly; stashes `stash@{0..2}` predate the run, on other branches). Not to be repeated.

## Wave gate
Wave 4 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 355 files / 5305 tests passed; desktop app frontend (`npm run check`, `npm test`: 29 files / 401 tests) green; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok on three runs; one earlier run in the same wave failed at its test step and the failing test was not captured, three later runs on the same tree passed (an unobserved flake; the 161/t003 agent also saw `process::tests::a_program_past_its_limit_is_killed_with_its_children` fail once under parallel load).
