# Task 003 — Shell: effective stage, `boot` and `ui.inspect` parts, requests, menu model

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Status:** done
- **Type:** feature
- **Area:** desktop/crates/shell
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002

## Goal
The shell computes this run's effective stage (scripted runs, `--onboarding`), exposes it in `boot` and
`ui.inspect`, handles the three page requests with their refusals, and disables the Daemons menu items while
the onboarding is open.

## Context / why
`desktop-onboarding.md` O3, O4, O6, O7, O13, O14, O15, § Public contract 2. Tauri-free (rule 4 of
`desktop/AGENTS.md`); the app binary wires it in task-004.

## Scope references
- `swe/features/desktop-onboarding.md` O3, O4, O6, O7, O13–O15, § Public contract 2, § Behavior (Start)
- `desktop/crates/shell/src/page.rs` (`boot`), `control.rs` (`view`, `ui.inspect`), `menus.rs` (`daemons_menu`, `model`), `switch.rs`, `state.rs`, `daemons.rs` (`PAGE_COMMANDS`), `transfers_view.rs`/`transports.rs` (what is open), `usage.rs` (the existing "scripted" input)
- `desktop/crates/model/src/pin.rs` (the pin's asset size for this target)

## What to build
- `OnboardingRun { effective, forced }` from the stored stage, `scripted` and `forced` per O13/O14 (forced with a stored `Done` reclassifies by O2 without storing). Exposed as `launch_probe_allowed()` (false when effective is `new`).
- `boot.onboarding`: `{ stage, forced, localDownloadBytes? }` (`localDownloadBytes` from the pin for this target; absent when local is unsupported).
- `ui.inspect.onboarding`: `{ stage, forced, attempt? }`.
- Requests (never from automation, like `Request::Usage`): attempt, select (refused `done`, `not_found`, `busy` when any daemon transport, SSH session or transfer is open; answers the keys and clears what `boot` would clear for the page's storage), finish (writes `Done`, the effective stage becomes `done`).
- Menu model: while effective is not `done`, daemon entry items, local actions and "Manage Daemons…" are disabled; a new item id for "Show the Welcome Tour" (task-004 draws it) is disabled too.

## Acceptance criteria
- [ ] Effective stage for scripted/not scripted × forced/not × each stored stage.
- [ ] `boot` and `ui.inspect` parts match the spec; `ui.inspect` never carries anything secret.
- [ ] Select is refused `busy` with an open transport or transfer, `done` after finish.
- [ ] The menu model's items are disabled before finish and enabled after.

## Test / verification plan
- `cd desktop && cargo test -p pistudiodesktop-shell`
- `cd desktop && cargo xtask layers`

## Notes
TODO(verify) O4: that `Storage::switch` plus `reset_remote()` has no other side effect on the transport
bridge or the SSH session when nothing is open; record the finding in the summary.
