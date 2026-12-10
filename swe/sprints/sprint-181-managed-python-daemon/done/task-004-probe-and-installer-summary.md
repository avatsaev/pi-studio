# Task 004 — Server: the probe and the installer (`managed-python.ts`) — Summary

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`ManagedPython` (`ensure(reason)`, `status()`, `onChange`, `remove()`, `stop()`) follows the spec's gate order: host probe (10 s, no imports), lock, retry policy, download (reusing `update/binary-install.ts`'s `downloadAsset`, now with a typed `ChecksumMismatchError`), uv at niceness 19 in its own process group with every `UV_*`/`TMPDIR` under `python/`, import check with BLAS threads at 1, atomic `current` switch. Attempt records survive `remove()`; the daemon's own pid never counts as a live lock holder; `retryAt` is ISO.

## Files created / changed
- packages/server/src/python/{managed-python.ts,managed-python.test.ts,managed-python-system.ts,managed-python-system.test.ts} (new; 83 + 17 tests)
- packages/server/src/update/binary-install.ts
- packages/server/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] Each branch of `ensure()`, including host / ready / installing-from-lock / refused / probe failed /
      unsupported / no space / busy / each failing step / success.
- [x] The spawn's environment, process group and niceness asserted; the time limits stop the group.
- [x] A hash mismatch executes nothing; a probe that hangs gives `probe_failed` after 10 s.
- [x] A failing install with five concurrent `ensure` calls spawns uv once.
- [x] A new `setId` builds beside the old env; `current` switches only after the import check.

## Follow-ups / TODO(verify)
- Real run on this machine (throwaway homes): 2.8-3.1 s, uv archive 19.07 MB, `python/` 324 MB / 9,595 files, peak RSS 104 MiB summed, nice 19 throughout, no stray writes; offline failure after 65.7 s with ISO `retryAt`. Known gaps: the daemon's own `fetch` ignores proxy env vars; `interpreters/` not pruned on a Python version change; macOS without Xcode CLT reports `probe_failed`; `remove()` does not signal another daemon's live uv.
