# Task 002 — Model and engine: the `onboarding` setting, classification, attempt cleanup, select

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Status:** done
- **Type:** feature
- **Area:** desktop/crates/model, desktop/crates/engine
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
`settings.json` holds an app-written `onboarding` value; storage classifies a folder once (O2), removes an
unconnected attempt entry at open (O5), and offers the setters and a no-reload select the shell needs.

## Context / why
`desktop-onboarding.md` O1, O2, O4, O5, § Public contract 1. Pattern: `usageId` (`Storage::set_usage_id`,
`Session::store_usage_id`), never reachable through `settings.set`.

## Scope references
- `swe/features/desktop-onboarding.md` O1, O2, O4, O5, § Public contract 1, § Behavior (Start)
- `desktop/crates/model/src/lib.rs` (`Settings` `:135`, `Settings::set`), `desktop/crates/model/src/registry.rs` (`lastUsedId`, `set_last_used` `:645`, `Kind`)
- `desktop/crates/engine/src/storage.rs` (`Storage::open` `~:118`, `switch` `~:252`, `set_usage_id` `~:317`, `forget_entry`), `session.rs` (`store_usage_id` `:328`, `switch_entry` `:169`), `settings_cmds.rs`

## What to build
- `Settings.onboarding: Option<Onboarding { stage: New|Existing|Done, attempt: Option<EntryId> }>` (camelCase JSON, unknown/invalid → `None`); `Settings::set` refuses `onboarding`.
- At `Storage::open`, before any page work: when absent, classify by O2's facts (a non-local entry, `lastUsedId`, any file in `daemon-state/`, any `workbench` key) and store `{stage}`; when the stage is not `Done` and `attempt` names an existing non-local entry, remove it (as `daemon.remove` does, including `forget_entry`) and clear `attempt`. A failed write keeps the value in memory and logs a short code.
- `Storage`/`Session` methods: `onboarding()`, `set_onboarding_attempt(Option<EntryId>)` (refused when `Done`; `not_found` for an unknown id), `finish_onboarding()` (idempotent, drops `attempt`), and `select_for_onboarding(id)` running the existing `switch` and returning the new entry's workbench keys (refused when `Done` or unknown).

## Out of scope
The `busy` refusal (needs transports; task-003), `boot`/`ui.inspect`, the Tauri commands.

## Acceptance criteria
- [ ] Classification: each O2 fact alone gives `existing`; none gives `new`; a stored stage is never reclassified; an invalid stored value is treated as absent.
- [ ] Cleanup: a non-local `attempt` entry is removed at open while not `Done`; "This machine" never; nothing after `Done`.
- [ ] `settings.set` with key `onboarding` is refused; `settings.get` does not answer it.
- [ ] `select_for_onboarding` sets `lastUsedId` and returns the entry's keys; refused when `Done`.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop-model -p pistudiodesktop-engine`
