# Task 002 — The onboarding setting, classification, cleanup, select — Summary

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`Settings.onboarding: Option<Onboarding{stage: New|Existing|Done, attempt?}>` (camelCase; invalid reads as absent; `Settings::set` refuses it); `Stage::classify` (O2); `Storage::open` classifies when absent and removes an unconnected non-local attempt entry while not done (registry, daemon-state, secrets); `Session::onboarding`, `set_onboarding_attempt`, `finish_onboarding`, `select_for_onboarding` (codes `done`, `not_found`, `write_failed`).

## Files created / changed
| File | Change |
|---|---|
| `desktop/crates/model/src/onboarding.rs` | new |
| `desktop/crates/model/src/lib.rs` | field, exports, tests |
| `desktop/crates/engine/src/storage.rs`, `session.rs` | open step, setters, 17 tests, 7 existing tests adjusted |
| `desktop/crates/shell/src/page.rs`, `usage/tests.rs` | two tests updated (settings.json now exists after open) |
| `desktop/apps/pistudiodesktop/src-tauri/src/commands/tests.rs` | one test updated |
| `desktop/docs/architecture.md` | paragraph on the setting |

## How it satisfies the scope
Deviations: `settings.json` is now written at every open; an `attempt` naming no entry is cleared at open as well.

## Build & test results
model 57, engine 124, shell 390 tests passed; clippy `-D warnings` clean; wasm check of the engine clean; the wave gate ran `cargo xtask ci` green.

## Acceptance criteria
- [x] Each O2 fact alone is `existing`, none `new`, stored stage never reclassified, invalid value absent
- [x] Non-local attempt removed at open while not done; never "This machine"; nothing after done
- [x] `settings.set` refuses `onboarding`; `settings.get` does not answer it
- [x] `select_for_onboarding` sets `lastUsedId`, returns the entry's keys, refused when done

## Follow-ups / TODO(verify)
Task 003 maps the codes to Tauri refusals, adds `busy`, parses the id string. O14 re-classification is the shell's. The failed-write test returns early under root.

## Wave gate
Wave 1 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0 (warnings only, none in changed files); `npm test` 352 files / 5134 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the two shell tests and one app test that assumed no settings.json after open were updated. `npm run fmt:check` reports 25 pre-existing files; none is a changed file.
