# Task 002 — Server: the pinned Python set

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (`python/`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A committed, hash-locked description of what the daemon installs: uv's version and per-target SHA-256, the
Python version, the requirements lock for the four targets, and a `setId` derived from all of it.

## Context / why
P6 (reproducible; a changed download is refused), P4 (a new set builds beside the old one), D8 (no RDKit).

## Scope references
- `swe/features/managed-python.md` P4, P6, P7, § Sizes and floors, § TODO(verify) (uv macOS floor)
- New: `packages/server/src/python/python-set.ts` (+ `.test.ts`), `packages/server/src/python/requirements.lock`
- `packages/server/package.json` `files` (the lock must ship in the npm tarball), `scripts/build-binary.mjs`
  (the lock compiled in or beside the binary)

## What to build
- Generate `requirements.lock` with uv for CPython 3.13, numpy, pandas and Matplotlib with their dependencies,
  hashes for every wheel, covering linux-x64, linux-arm64 (glibc ≥ 2.28), darwin-arm64 and darwin-x64. No
  RDKit. Record the exact command in the file's header and in `python-set.ts`'s doc comment so it can be
  regenerated.
- `python-set.ts`: `UV_VERSION`, `{ target → { url, sha256 } }` for the four uv archives, `PYTHON_VERSION`,
  the lock text, `setId` (a hash of all of them), `targetFor(platform, arch)`.
- The lock ships in the npm package and in the single binary.
- Check uv's macOS floor against the daemon's macOS targets; record the answer.

## Acceptance criteria
- [ ] Every target has a uv URL and SHA-256 (the test checks shape, not the network).
- [ ] The lock names numpy, pandas and Matplotlib, carries a hash on every requirement, and has no `rdkit`.
- [ ] `setId` changes when any part changes.
- [ ] `npm pack --dry-run -w packages/server` lists the lock.

## Test / verification plan
- `npx vitest run packages/server/src/python/python-set.test.ts`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
