# Task 005 — Server: Python in the sync pass, Pi processes, broadcast and shutdown — Summary

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`ExtensionsService` runs `ensure(reason)` after the packages step (inside the service mutex, outside `piPackagesLock`), or `remove()` when no selected pack lists python; only with autoSync on or for a manual sync, so existing Science users get it on the first `bootstrap` pass. `python.onChange` → `extension_packs_changed` reason `prerequisite`, which alone does not drop the model catalogue. `describe()` reads status from memory. `PI_STUDIO_PYTHON` is set on every Pi process after the provider env. Shutdown stops uv; `host_busy` looks again every 10 min, at most 6 times. Deselecting aborts a running install.

## Files created / changed
- packages/server/src/python/python-path.ts, test-support/fake-python-seams.ts (new)
- packages/server/src/extensions/{curated-packs,wire,sync-executor,extensions-service,extensions-rpc}.ts (+ tests)
- packages/server/src/agent/provider-registry.ts (+ test)
- packages/server/src/daemon/bootstrap.ts (+ 8 tests)
- packages/protocol/src/messages.ts (comment), prerequisites.test.ts
- packages/{server,protocol}/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] A sync with Science selected calls `ensure` once after the packages step, outside the lock; deselection
      calls `remove`.
- [x] Twenty list requests during an install start no process and no sessionless Pi process (catalogue kept).
- [x] A `prerequisite` broadcast leaves the model catalogue alone; a `selection` one still drops it.
- [x] Every Pi process's environment has `PI_STUDIO_PYTHON` (production bootstrap).
- [x] Shutdown during an install stops uv; the next start reads `interrupted`.
- [x] `host_busy` looks again six times, then stops.

## Follow-ups / TODO(verify)
- The existing bootstrap test of a manual Science sync now sets `python: { managed: false }` with fake seams so it cannot start a real install.
