# Task 004 — Workbench: inline images refresh when their file changes — Summary

- **Sprint:** sprints/sprint-180-figure-row
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
Inline images (not figures) refresh when their file changes: `refreshInlineImages()` from the debounced files-changed pass asks `stat` (a `length: 0` download: no bytes) at most once per 5 s per image and downloads only when size or mtime differ; a gone file or failed check keeps the shown image. The daemon now accepts `length: 0` (Begin and End, no Chunk).

## Files created / changed
- packages/workbench/src/lib/inline-image-cache.ts, hooks/use-inline-image.ts, lib/connection/files-changed.ts
- packages/workbench/src/host/{types,browser-files}.ts (ViewableFile.size/mtimeMs, HostFiles.stat)
- packages/server/src/files/file-transfer.ts (+ test)
- swe/features/inline-image-rendering.md, swe/features/desktop-client-protocol-followups-2.md
- packages/{workbench,server}/AGENTS.md, packages/workbench/README.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] A rewritten `plot.png` updates within a second of the call's end, after one check and one download.
- [x] 100 tool calls that do not touch the file download none of its bytes again.
- [x] Immutable records (figures) are never checked.

## Follow-ups / TODO(verify)
- TODO(verify) answered: `length: 0` was rejected (`invalid_range`) and is now accepted. The Rust stand-in daemon in `desktop/crates/transfer/src/testing/connection.rs` still rejects it; the engine never sends it.
