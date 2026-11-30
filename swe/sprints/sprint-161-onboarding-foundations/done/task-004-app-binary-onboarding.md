# Task 004 — App binary: `--onboarding`, launch probe gate, commands, Help menu item

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Status:** done
- **Type:** feature
- **Area:** desktop/apps/pistudiodesktop/src-tauri
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003

## Goal
The app takes `--onboarding`, skips the launch download while the stage is `new`, exposes the three page
commands, and draws "Show the Welcome Tour" in a Help menu on Linux, Windows and macOS, emitting
`onboarding_tour`.

## Context / why
`desktop-onboarding.md` O3, O7, O8, O13, O14, § Public contract 2. Today `bridge.rs spawn_owner` runs
`daemon.local.refresh` at launch, whose `ensure_binary` downloads the pinned daemon before the page shows.

## Scope references
- `swe/features/desktop-onboarding.md` O3, O7, O8, O13, O14, § Public contract 2
- `desktop/apps/pistudiodesktop/src-tauri/src/main.rs` (`Args`, `scripted` for usage), `bridge.rs` (`spawn_owner`, the launch probe), `commands.rs`, `build.rs` (command list), `capabilities/default.json`, `permissions/`, `menu.rs` (`bar`, `on_event`, `in_application_menu`), `daemons.rs` (`LOCAL_SUPPORTED`)
- `desktop/docs/control-protocol.md` (flags list), `main.rs`'s top doc

## What to build
- `--onboarding` (env `PISTUDIODESKTOP_ONBOARDING`), with an `Args::try_parse_from` test; passed into the shell's `OnboardingRun`.
- Launch probe: queued only when `launch_probe_allowed()`.
- Tauri commands `onboarding_attempt`, `onboarding_select`, `onboarding_finish` over task-003's requests; listed in `build.rs`, allowed in `capabilities/default.json`.
- Menu: Linux/Windows add the item after "Check for Updates…" in Help; macOS gains a Help menu holding it. Click → `bring_forward` and emit `onboarding_tour`. Disabled per the menu model.

## Acceptance criteria
- [ ] A run with an effective stage `new` queues no `daemon.local.refresh` at launch (test on the bridge's decision, or `ui.inspect` showing local `checking` never reached).
- [ ] The three commands answer and refuse as task-003 defines, from the page's capability.
- [ ] The Help item exists on each system (`ui.inspect.menus`), is disabled before finish, and emits `onboarding_tour`.
- [ ] Existing platform-check and update-check scripts still pass their unit tests.

## Test / verification plan
- `cd desktop && cargo fmt --all && cargo xtask ci`
- Manual, Linux: `npm run app` in `desktop/apps/pistudiodesktop` with `--onboarding --config-dir <new>`; `ui.inspect` shows `onboarding.stage: "new"` and no download in the log.
