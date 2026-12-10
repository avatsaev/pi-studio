# Task 004 — Server: figure folders removed with their agent

- **Sprint:** sprints/sprint-179-figures-tool
- **Status:** in_progress
- **Type:** feature
- **Area:** packages/server (agent manager, bootstrap)
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-003

## Goal
Deleting an agent removes its figures folder, and a daemon start removes folders that belong to no agent.

## Context / why
P1 (one folder per agent), L4 (bounded disk), L10 (one sweep per start, never retried in that process).

## Scope references
- `swe/features/timeline-figures.md` § Daemon (`agent/figure-store.ts` row), L10, § Data & persistence
  touchpoints, § Error handling (agent deleted, imported session)
- `packages/server/src/agent/figure-store.ts` (from task-003)
- `packages/server/src/agent/agent-manager.ts` (`deleteAgent`, around line 173)
- `packages/server/src/daemon/bootstrap.ts`

## What to build
- `removeAgentFigures(home, agentId)`: removes the folder; a failure is logged and does not stop the delete.
- `sweepFigures(home, knownAgentIds)`: once per start, after the daemon is listening, in the background, one
  folder at a time; a failure is logged and not tried again in that process.
- Archiving keeps figures.
- Root `AGENTS.md` (the `figures/` entry) is written in sprint-180/task-005.

## Acceptance criteria
- [ ] Deleting an agent removes `figures/<agentId>/`; a removal that fails still deletes the agent.
- [ ] A folder with no agent is removed by the next start; folders of live and archived agents stay.
- [ ] The sweep runs once per start, after listening (test on the bootstrap order).

## Test / verification plan
- `npx vitest run packages/server/src/agent/figure-store.test.ts packages/server/src/agent/agent-manager.test.ts`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
