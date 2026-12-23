# Task 002 — Delete the relay crate and its codes

- **Sprint:** sprints/sprint-206-sunset-desktop-rust
- **Status:** done
- **Type:** refactor
- **Area:** desktop (relay, transfer, xtask)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
No relay client is compiled into the app.

## Scope references
- `desktop/crates/relay/`
- `desktop/Cargo.toml`, `src-tauri/Cargo.toml`, `crates/model/Cargo.toml`
- `desktop/xtask/src/layers.rs`
- `desktop/crates/transfer/src/engine/connector.rs`, `src-tauri/src/transfers/engine.rs`

## What to build
- Delete the crate, its stand-in and `relay_tests.rs`; drop `crypto_box` and `form_urlencoded`.
- Remove the relay's codes from the retried and final lists.
- Remove `relay` from the layer table and its tests.

## Acceptance criteria
- [x] `crypto_box` is not in `Cargo.lock`.
- [x] `cargo xtask layers` passes.

## Test / verification plan
- `cargo xtask ci`.
