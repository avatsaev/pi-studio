# Task 003 — The app name: "MolAgent" after "Scientist"

- **Sprint:** sprints/sprint-164-science-work-step
- **Status:** done
- **Type:** feature
- **Area:** desktop (model, engine, shell, app binary, desktop host) + packages/workbench (host types, ui-store, ConnectionBar, onboarding end)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** —

## Goal
When the onboarding ends with "Scientist" the app stores `appName: "molagent"`; the window title and the
toolbar's brand read "MolAgent", at once and after every later launch, whatever daemon is current.
"Coding" stores "Pi Studio".

## Context / why
Grill D34 (owner, 2026-12-06: stored, no later switch, window title too); spec § Addition 2026-12-06
N1–N5. The workbench's own storage is per daemon entry on desktop (`host/storage.ts` `adopt`), so the
name lives in the app's `settings.json`.

## Scope references
- Spec § Addition N1–N5
- `desktop/crates/model/src/lib.rs` (settings; how `onboarding` was added in sprint 161/task-002), `desktop/crates/engine/src/storage.rs`, `session.rs` (`settings.set` refusals)
- `desktop/crates/shell/src/onboarding.rs` (`Request::Onboarding`, ops), `page.rs` (`boot.app`)
- `desktop/apps/pistudiodesktop/src-tauri/src/{main.rs,commands.rs,bridge.rs}`, `build.rs`, `capabilities/default.json`, `tauri.conf.json` (window title)
- `desktop/apps/pistudiodesktop/src/host/onboarding.ts`, `src/main.tsx` (`app: { title: "Pi Studio" }` today)
- `packages/workbench/src/host/types.ts` (`HostOnboarding`), `stores/ui-store.ts`, `features/connection/ConnectionBar.tsx` (`app.title`), `features/onboarding/onboarding-store.ts` (the end: `finished`/`handover`)
- `desktop/docs/control-protocol.md`, `desktop/docs/architecture.md`

## What to build
- Model: `appName` setting (`molagent` | absent); unreadable → absent; `settings.set` refuses it.
- Shell/engine: an onboarding op to set it, allowed in every stage (also a forced run on a `done` folder); `boot.app.title` from it; `ui.inspect.settings` shows it.
- App: Tauri command `onboarding_app_name` (in `build.rs`, capabilities); the main window's title from the setting at creation (no "Pi Studio" flash) and updated when the command runs.
- Desktop host: `onboarding.setAppName(name)`; `main.tsx` passes `boot.app.title` as `app.title`.
- Workbench: `HostOnboarding.setAppName`; `ui-store.appTitle` initialised from `host.app.title`; `ConnectionBar` shows `appTitle`; the onboarding calls `setAppName` when it ends (`finished` or `handover`) with the persona's name and sets `appTitle` when it resolves (a failure is logged; the onboarding still ends).
- Tests: Rust (setting parse, refusal, op in each stage, `boot.app.title`); host (`setAppName` invokes the command); workbench (the end calls it with the right name).

## Acceptance criteria
- [ ] `settings.json` holds `"appName": "molagent"` after a Scientist run and no `appName` after a Coding run.
- [ ] `boot.app.title` and the window title follow it at launch; `settings.set appName` is refused.
- [ ] The toolbar shows the stored name; the browser host is unchanged.

## Test / verification plan
- `cd desktop && cargo fmt --all && cargo test -p pistudiodesktop-model -p pistudiodesktop-engine -p pistudiodesktop-shell`
- `cd desktop/apps/pistudiodesktop && npm run check && npx vitest run src/host`
- `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/stores && npx tsc -b packages/workbench`
