# Task 002 — The daemon closes idle Pi processes — Summary

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- Config `agents.idleTimeoutMinutes` (number ≥ 0, default 20) and env `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`
  (wins; a value that is not a finite number ≥ 0 is ignored).
- `AgentManager`: `clock` dep; last-activity time per agent restarted by `attachSession`, by taking and by releasing a
  claim, and by `touch(id)` (called by `ensureSession` when it hands out the attached session); read accessors
  `isClaimed`, `isSpawning`, `lastActivityAt`; `closeIdleSession(id)` detaches the session synchronously, saves the
  handle on the record (`updatedAt` untouched, so list order does not move), closes in the background (failure
  logged). Archive/delete drop the activity entry.
- `agent/idle-session-reaper.ts`: `startIdleSessionReaper` (returns `null`, no timer, for period 0). Sweep every
  60 s (unref'd), eligibility before and after `hasChildProcesses()` (same session object required), one `info` line
  per closed process, per-agent errors logged and the sweep continues, no overlapping sweeps.
- Production bootstrap: reaper from `config.agents.idleTimeoutMinutes`, `hasPendingUi` from
  `AgentUiService.listPending`, `releaseUi` = `AgentUiService.sweep(id, "aborted")`, `idle sweep` shutdown step before
  `agents`; test seam `DaemonOptions.idleSweepPeriodMs`.
- Docs: root `AGENTS.md` config table, `packages/server/AGENTS.md` (layout, "Idle Pi processes" bullet, shutdown
  order, config), `packages/server/README.md` (env table, lifecycle paragraph).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/src/agent/idle-session-reaper.ts` (+ `.test.ts`, 16 tests) | created |
| `packages/server/src/daemon/idle-sessions-e2e.test.ts` | created (real daemon, mock provider) |
| `packages/server/src/agent/agent-manager.ts` | idle clock, accessors, `closeIdleSession`, `clock` dep |
| `packages/server/src/agent/agent-service.ts` | `ensureSession` touches |
| `packages/server/src/config/daemon-config.ts` (+ test) | key + env overlay |
| `packages/server/src/daemon/bootstrap.ts` | reaper wiring, shutdown step, `idleSweepPeriodMs` |
| `packages/server/src/daemon/shutdown.test.ts` | production step order gains `idle sweep` |
| `AGENTS.md`, `packages/server/AGENTS.md`, `packages/server/README.md` | docs |

## How it satisfies the scope
Spec § A1, A2, A5, A6 and the Part A error-handling rows. Deviations: none functional. `closeIdleSession` leaves the
record's `updatedAt` alone (spec says "save persistence"; `updatedAt` feeds `lastActivity`/ordering in `list_agents`).
`agent_session_stats_request` already goes through `requireSession` (no `ensureSession`), so it needed no change; the
e2e test proves it neither starts a process nor keeps an idle agent alive.

## Build & test results
```
$ npx vitest run packages/server/src/agent/idle-session-reaper.test.ts packages/server/src/agent/providers \
    packages/server/src/config packages/server/src/daemon/idle-sessions-e2e.test.ts \
    packages/server/src/daemon/shutdown.test.ts packages/server/src/agent/agent-manager.test.ts \
    packages/server/src/agent/archive.test.ts
Test Files 21 passed (21) / Tests 385 passed (385)
$ npx oxlint / npx oxfmt --check on every changed file   # clean
$ npx tsc -p packages/server --noEmit
no errors outside sprint 166's in-flight `streams`/`agentStreams` changes (not this task's files)
$ npx vitest run packages/server/src/agent packages/server/src/config packages/server/src/daemon
24 failed, all in files that call sprint 166's new `streams` dependency (`Cannot read properties of undefined
(reading 'count')` in `sendStreamFrame`): answer-at-once, compact-handler, ephemeral-stream, one-turn-at-a-time,
external-fixtures-e2e. Not caused by this task.
$ npm run build:server   # fails only on the same sprint 166 errors
```

## Acceptance criteria
- [x] Idle mock agent: one sweep closes it, `list_agents` still `idle`, no `agent_update`, `persistence` saved
      (`idle-session-reaper.test.ts` "closes an agent idle…"; `idle-sessions-e2e.test.ts`).
- [x] A prompt on that agent runs a turn on a new session (e2e: `send_agent_prompt` → `agent_update`, stats answer again,
      closed again after the period).
- [x] Not closed: running turn / compaction claim / spawn in flight / pending dialog / child processes / member absent
      (reaper tests).
- [x] Activity during `hasChildProcesses()` → not closed (touch and re-attach variants).
- [x] `close()` rejection logged, sweep goes on; a rejecting child check also logged, sweep goes on.
- [x] Period 0 (file or env): `startIdleSessionReaper` returns `null`, no timer (unit); e2e: nothing closed with 0;
      env parsing in `daemon-config.test.ts`.
- [x] Stats request on a closed agent starts no process, repeated stats on a live idle agent do not keep it alive (e2e
      polls stats while the agent idles).

## Follow-ups / TODO(verify)
- `swe/architecture/config.md` (spec) was not edited; it lists config keys and may want the new one.
- Task 003 (live check against a real Pi, resume latency, background-job survival) remains for the orchestrator.
