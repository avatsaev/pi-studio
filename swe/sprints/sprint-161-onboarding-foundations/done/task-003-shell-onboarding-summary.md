# Task 003 — Shell: effective stage, parts, requests, menu model — Summary

- **Sprint:** sprints/sprint-161-onboarding-foundations
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`desktop/crates/shell/src/onboarding.rs` (Tauri-free): `OnboardingRun` (`at_launch`, `launch_probe_allowed`), pure `effective_stage` (O13/O14), `download_bytes(&DaemonPin)`, `state_files_exist`; `boot.onboarding` and `ui.inspect.onboarding`; `Request::Onboarding(Attempt|Select|Finish)` (never from automation) with refusals `done`, `not_found`, `busy` (transport, SSH session, transfer); the Daemons menu gated while not done; Help item `onboarding.tour` (disabled until done); `take_change` reports a stage change so menus redraw.

## Files created / changed
| File | Change |
|---|---|
| `desktop/crates/shell/src/onboarding.rs`, `onboarding/tests.rs` | new, 24 tests |
| `desktop/crates/shell/src/{lib,control,page,menus,daemons,tests}.rs` | wiring, gating, tour item |
| `desktop/AGENTS.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md` | docs |

## How it satisfies the scope
Gap between 161/t002 and the spec: the engine refuses attempt and select when the stored stage is `done`, which would break `--onboarding` on an already-done folder (O14). The shell handles it: attempt becomes a no-op `ok` (id still checked), select uses `daemon.switch` and answers only the entry-scope keys. `daemons_menu(view)` is kept and delegates to `daemons_menu_gated(view, true)` until 161/t004 switches the app to the gated form.

## Build & test results
`cargo test -p pistudiodesktop-shell` 412 + 1 passed; clippy `-D warnings`, `cargo fmt --all --check`, `cargo xtask layers`, wasm check, `cargo check -p pistudiodesktop -p pistudiodesktop-cli --all-targets` ok.

## Acceptance criteria
- [x] Effective stage for scripted × forced × stored stage (pure matrix and `at_launch` over real folders)
- [x] `boot` and `ui.inspect` parts match the spec; nothing secret in `ui.inspect`
- [x] Select refused `busy` with an open transport/SSH/transfer, `done` after finish
- [x] Menu items disabled before finish, enabled after

## Follow-ups / TODO(verify)
O4 finding (read from the code, to be proven live in 163/t002): `Storage::switch` writes the left entry's keys and `lastUsedId`, loads the new keys; `reset_remote()` runs only when the entry changed and only empties the remote queue and sets remote `Unknown`; with nothing open (select is refused `busy` otherwise) neither touches the transport bridge, SSH session, local queue or `ssh_closed`. 161/t004 wires: `OnboardingRun::at_launch` before the first probe, `launch_probe_allowed()`, `menu.rs` to the gated menu, the `onboarding.tour` click to the `onboarding_tour` event, the three Tauri commands.

## Wave gate
Wave 2 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 354 files / 5245 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
