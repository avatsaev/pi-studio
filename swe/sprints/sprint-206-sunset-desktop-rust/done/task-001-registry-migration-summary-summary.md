# task-001-registry-migration-summary — summary

## What was implemented
`decode_registry_any` drops `relay` entries from the raw JSON and reports their ids; open deletes their pairing link and state file, raises `relay_entries_removed`, and treats such a folder as used.

## Files created/changed
`desktop/crates/{model,engine,secrets,shell}`, `src-tauri`, `src/host/boot.ts`.

## How it satisfies the scope
Spec migration rules.

## Build & test results
`cargo xtask ci` green (8 steps, 1722 tests). One SSH transport test failed once in a `cargo test --workspace` run and passed in 4 later runs. CLI run on a folder with a relay entry showed the notice and rewrote the file.

## Acceptance criteria
Met.

## Follow-ups
`SecretKind::PairingLink` stays to delete old items.
