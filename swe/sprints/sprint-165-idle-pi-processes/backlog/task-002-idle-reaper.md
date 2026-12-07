# Task 002 — The daemon closes idle Pi processes

- **Sprint:** sprints/sprint-165-idle-pi-processes
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent manager, config, bootstrap)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
An agent that did nothing for the idle period (20 minutes by default) loses its Pi process; its next
prompt resumes it.

## Context / why
A session is closed only by archive, delete, replacement or shutdown (`AgentManager.attachSession`,
`archiveAgent`, `deleteAgent`, `closeAll`). Every chat that ran one prompt keeps a process of at least
113 MiB (measured) for the daemon's lifetime. The resume path exists: every prompt after a daemon restart
goes through `ensureSession` → `spawnOrResumeSession`.

## Scope references
- `swe/features/daemon-performance.md` § A1, A2, § Behavior Part A (A5, A6), § Error handling (first six rows)
- `packages/server/src/agent/agent-manager.ts` (`claim`, `spawnOnce`, `attachSession`,
  `detachDeadSession`, `persistSessionHandle`, `closeAll`)
- `packages/server/src/agent/agent-service.ts` (`ensureSession`)
- `packages/server/src/agent/agent-ui/agent-ui-service.ts` (`listPending`, `sweep`)
- `packages/server/src/config/daemon-config.ts` (`persistedConfigSchema`, `overlayEnv`)
- `packages/server/src/daemon/bootstrap.ts`, `packages/server/src/daemon/shutdown.ts`

## What to build
- Config: `agents.idleTimeoutMinutes` (number ≥ 0, default 20) and `PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES`
  (wins; a value that is not a number ≥ 0 is ignored).
- `AgentManager`: a last-activity time per agent, restarted by `attachSession`, by taking and releasing a
  claim, and by a new `touch(id)` that `ensureSession` calls when it hands out the attached session. Two
  read accessors the sweep needs: whether a claim is held, whether a spawn is in flight.
- `AgentManager.closeIdleSession(id)`: saves the session's persistence handle on the record, sets
  `managed.session = null`, then closes the session in the background (a failure is logged). The closed
  session's own exit must not mark the agent `error` (`detachDeadSession` already ignores a session that
  is no longer the attached one).
- `agent/idle-session-reaper.ts`: the sweep of § Behavior Part A, with injected clock, timer,
  `hasPendingUi(agentId)` and logger. Eligibility is checked before and again after
  `hasChildProcesses()`. One info line per closed process (`agentId`, `idleMinutes`).
- Production bootstrap: construct it with the configured period (not at all when 0), `hasPendingUi` from
  `AgentUiService.listPending`, sweep the agent's retained surfaces on close, and stop the timer in the
  shutdown steps before `closeAll`.

## Out of scope
The dev daemon. A client-visible signal. Changing what a process-less agent answers to
`agent_session_stats_request` or `agent_thinking_levels_request`.

## Acceptance criteria
- [ ] Given a mock agent idle past the period, one sweep closes its session; `list_agents` still shows it
      `idle`; no `agent_update` was broadcast; the record's `persistence` is saved.
- [ ] Given that agent, `send_agent_prompt` runs a turn on a new session.
- [ ] Not closed: a running turn, a compaction in progress, a spawn in flight, a pending `agent_ui`
      dialog, `hasChildProcesses()` true, a session without the member.
- [ ] Given activity that arrives while `hasChildProcesses()` is pending, the agent is not closed.
- [ ] Given a session whose `close()` rejects, the sweep logs it and goes on with the next agent.
- [ ] Given period 0 (file or environment), no timer is started.
- [ ] `agent_session_stats_request` on a closed agent starts no process, and repeated stats requests on a
      live idle agent do not keep it alive.

## Test / verification plan
- Unit tests with a fake clock for the reaper and the manager's activity rules; one daemon-level test
  with the mock provider (`packages/server/src/daemon/`).
- `npx vitest run packages/server/src/agent packages/server/src/config packages/server/src/daemon`
- `npm run build:server`

## Notes
Detach before the close, not a claim around it: a prompt that arrives during the close must resume a new
process, not be refused with `busy`. Sprint 166 edits `daemon/bootstrap.ts` and `agent-service.ts` too:
when the two sprints run side by side, this task's bootstrap edit and `ensureSession` edit are the
meeting points.
