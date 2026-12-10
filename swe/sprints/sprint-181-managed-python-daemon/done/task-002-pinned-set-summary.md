# Task 002 — Server: the pinned Python set — Summary

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`python/python-set.ts`: uv 0.13.13 archives for the four targets (Linux uses the static musl archives) with SHA-256 from the release `.sha256` files, CPython 3.13.18, `setId` over every part (lock comments excluded). One hash-locked `requirements.lock` (12 packages): `uv pip compile` gave byte-identical output for all four targets. The lock ships in `dist/python/` (npm) and `python-set/requirements.lock` in the binary's version folder.

## Files created / changed
- packages/server/src/python/{python-set.ts,python-set.test.ts,requirements.lock} (new)
- packages/server/scripts/copy-assets.mjs (new), packages/server/package.json (build)
- scripts/build-binary.mjs (+ test)
- packages/server/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] Every target has a uv URL and SHA-256 (the test checks shape, not the network).
- [x] The lock names numpy, pandas and Matplotlib, carries a hash on every requirement, and has no `rdkit`.
- [x] `setId` changes when any part changes.
- [x] `npm pack --dry-run -w packages/server` lists the lock.

## Follow-ups / TODO(verify)
- TODO(verify) answered: uv's macOS floor is macOS 13 (Ventura), the same as Bun's, so the daemon's macOS targets need nothing extra.
