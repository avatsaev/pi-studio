# Task 001 — Drop relay entries at open and remove the kind

- **Sprint:** sprints/sprint-206-sunset-desktop-rust
- **Status:** done
- **Type:** refactor
- **Area:** desktop (model, engine, shell, app)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
Opening an app folder keeps every non-relay entry, cleans up after the relay ones, and no code can create one again.

## Scope references
- `swe/features/sunset-relay-web-client.md` § Desktop migration
- `desktop/crates/model/src/registry.rs`, `lib.rs`, `pairing.rs`
- `desktop/crates/engine/src/{storage,secret,local,session,daemon_cmds}.rs`
- `desktop/crates/shell/src/{daemons,owner_access,transports,usage}.rs`
- `desktop/apps/pistudiodesktop/src-tauri/src/{transport,commands}.rs`
- `desktop/apps/pistudiodesktop/src/host/boot.ts`

## What to build
- `decode_registry_any` strips `relay` entries before the typed decode and returns their ids.
- `Storage::open` deletes their secrets and state files, then writes the registry; notice `relay_entries_removed`.
- Remove `Kind::Relay`, `NewEntry::Relay`, `Update::new_link`, `Slot::PairingLink`, `DialPlan::PairingLink`, `relay_address`, `model::pairing`, `Via::Relay`, the relay route, `daemons_relay` in the usage event.
- `boot.ts` accepts and words `relay_entries_removed` and `secret_not_removed`.

## Acceptance criteria
- [x] Versions 1, 2 and 3 with a relay entry keep the other entries, their secrets and unknown fields.
- [x] The link and the state file are gone after open; a second open changes nothing and calls the store zero times.
- [x] A store that refuses the delete gives `secret_not_removed` and still drops the entry.
- [x] `daemon.add` with `kind: "relay"` is refused as bad parameters.

## Test / verification plan
- `cargo test -p` model, engine, shell, secrets, app; `npm test` in `apps/pistudiodesktop`.
- `cargo xtask ci` at sprint end.
