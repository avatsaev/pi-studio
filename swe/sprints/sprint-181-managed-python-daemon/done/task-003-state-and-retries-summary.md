# Task 003 — Server: install state, lock and retry policy (pure) — Summary

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`python/install-state.ts`: pure, clock and pid-liveness injected. `state.json` (atomic; a damaged file set aside as `.corrupt-<ts>`), `mayAttempt(state, setId, reason, now)` with the retry table (offline/interrupted: 3 attempts at +1 h and +24 h then manual; install_failed/no_space/checksum_mismatch manual only; unsupported_platform never), 10-minute automatic and 60 s manual floors across sets, the install lock, and `hostBusy`.

## Files created / changed
- packages/server/src/python/{install-state.ts,install-state.test.ts} (new, 40 tests)
- packages/server/AGENTS.md

## Build & test results
Full gates after the wave: `npm run build`, `npm run typecheck`, `npm run lint` (no warnings in changed files), `npm run fmt:check` clean; `npm test` 447 files, 6854 tests passed (one run failed once in `idle-sessions-e2e.test.ts`, a load-timing test not touched here; passed 3/3 alone and on the full rerun). Desktop gate `cargo xtask ci`: all 8 steps passed.

## Acceptance criteria
- [x] One test per retry-table row, with simulated restarts between attempts.
- [x] A daemon that restarts every few seconds gets one attempt, then waits; three in all.
- [x] Ten manual retries within a minute start one attempt.
- [x] A lock with a dead pid reads as no lock; with a live one, as held.
- [x] An unreadable state file is set aside and reads as no attempts.

## Follow-ups / TODO(verify)
- Signatures differ from the task text: `readState` takes a logger, `mayAttempt` takes `setId`; `writeLock`/`removeLock`/`withAttemptStart`/`withResult` added for task 004.
