# Task 001 — Version floor and minimum daemon version — Summary

- **Sprint:** sprints/sprint-163-onboarding-close
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Floor raised to 0.0.137 with `npm run version:set -- 0.0.137` (8 lockstep `package.json`, internal ranges, generated version files, `package-lock.json`); `MIN_CLI_VERSION` in `desktop/crates/shell/src/cli_answers.rs` is 0.0.137 (npm had 0.0.136 as the highest published version, the old floor was 0.0.134). Tests that used 0.0.131 as an accepted version moved to 0.0.136 (too old) / 0.0.137 and 0.0.140 (accepted), `PIN` in `supervisor/tests.rs` is 0.0.137. Docs updated: `desktop/AGENTS.md`, `desktop/docs/development.md`, root `AGENTS.md`; orchestrator also fixed `src-tauri/src/commands/tests.rs:211`, `desktop/docs/architecture.md` (:273, :374), `desktop/docs/control-protocol.md` (:110, :112) and the comment in `scripts/platform-checks/macos.mjs`.

## Files created / changed
8 lockstep `package.json`, `version.generated.ts` files, `package-lock.json`; `desktop/crates/shell/src/{cli_answers,daemons,page}.rs`, `remote_supervisor/tests.rs`, `supervisor/tests.rs`; `desktop/apps/pistudiodesktop/src-tauri/src/commands/tests.rs`, `scripts/platform-checks/macos.mjs`; the docs above.

## Build & test results
`node --test 'scripts/release/*-test.mjs'` 19 passed; app release scripts 60 passed; `cargo test -p pistudiodesktop-shell` 412 passed; after `npm run build` the dist version test is green (wave gate).

## Acceptance criteria
- [x] The 8 lockstep files, internal ranges, generated version files and the lock hold 0.0.137
- [x] `boot.app.minDaemonVersion` is 0.0.137 (`page.rs`, `daemons.rs`, `commands/tests.rs` tests)

## Follow-ups / TODO(verify)
`desktop/daemon-pin.json` is written by the release's pin step, not by hand. Historical "0.0.127" mentions in `desktop/docs/platform-checks.md` and `development.md` describe past runs and were left. If another push to `main` publishes 0.0.137 before this merges, the release will be a higher number, still above the minimum.

## Wave gate
Wave 5 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 356 files / 5320 tests passed; desktop app frontend `npm run check` + `npm test` (29 files / 401 tests) green; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the orchestrator updated `commands/tests.rs:211` (and the docs/comment naming 0.0.127) that the 163/t001 agent missed; `node --test` of the root and app release scripts: 19 and 60 passed.
