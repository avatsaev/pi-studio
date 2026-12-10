# Task 003 — Server: install state, lock and retry policy (pure)

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (`python/`)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The decisions that keep a failing install from loading the host are pure functions with tests: whether an
attempt may start, how the state file and the lock are read, and whether the host is busy.

## Context / why
D9 and § Load safety: the retry table, the 10-minute and 60-second floors, the lock across daemon restarts
(L1), the busy check at a daemon start (L11, P13). Pure so every row of the table is tested without uv.

## Scope references
- `swe/features/managed-python.md` § Retries, § Limits (L1, L11), § Data & persistence touchpoints
  (`state.json`, `install.lock`)
- New: `packages/server/src/python/install-state.ts` (+ `.test.ts`)
- The set-aside pattern for damaged files: `packages/server/src/viewers/viewer-settings-state.ts`

## What to build
- `readState(dir)` / `recordAttemptStart` / `recordResult`: `state.json` per `setId` with attempts, start and
  end times, last result; an unreadable file is set aside as `.corrupt-<timestamp>` and read as "no attempts".
  Written atomically.
- `readLock(dir, isAlive)`: the pids, or `null` when none lives.
- `mayAttempt(state, reason, now)`: the retry table row by row (`offline`/`interrupted` three attempts with 1 h
  and 24 h waits; `install_failed`/`no_space`/`checksum_mismatch` manual only; `unsupported_platform` never);
  the 10-minute floor between starts; a manual attempt 60 s after the previous ended; a new `setId` starts its
  own count. Returns the recorded failure when it may not.
- `hostBusy({ load1, cpus, availableBytes })`: load above the CPU count or under 1 GiB available.
- An attempt without a result reads as `interrupted`.

## Acceptance criteria
- [ ] One test per retry-table row, with simulated restarts between attempts.
- [ ] A daemon that restarts every few seconds gets one attempt, then waits; three in all.
- [ ] Ten manual retries within a minute start one attempt.
- [ ] A lock with a dead pid reads as no lock; with a live one, as held.
- [ ] An unreadable state file is set aside and reads as no attempts.

## Test / verification plan
- `npx vitest run packages/server/src/python/install-state.test.ts`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
