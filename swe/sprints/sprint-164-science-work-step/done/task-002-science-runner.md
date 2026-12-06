# Task 002 — The science runner: temporary agent, command, outcome, cleanup

- **Sprint:** sprints/sprint-164-science-work-step
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (features/onboarding, sessions)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** —

## Goal
A module-level store runs `/molagent:onboarding` in a temporary agent and reports its outcome; labelled
leftovers are deleted on connection open; the sessions UI never lists such an agent.

## Context / why
Grill D28, D29; spec § Addition 2026-12-06 S5, S6, S7, S9. The probe of 2026-12-06 (in the spec) gives
the exact wire behaviour: `listCommands` spawns the agent, the run ends at `agent_update` `idle`, `delete`
mid-dialog resolves it `aborted`.

## Scope references
- Spec § Addition 2026-12-06 S5–S7, S9
- `packages/client/src/pistudio-client.ts`: `createAgent`, `agent(id).listCommands/send/delete`, `onAgentUpdate`, `onAgentUiResolved`
- `packages/workbench/src/features/agent-ui/agent-ui-store.ts` (`useAgentUiPending`, `useAgentUiResolved`, `respondToUi`; attaches itself to the connection at module load)
- `packages/workbench/src/features/agent-ui/outcome-line.ts` (how a resolved entry reads as dismissed)
- `packages/workbench/src/lib/connection/connection-store.ts` (client, status, `server_info.homeDir`)
- Session list and pickers: `features/sessions/SessionList.tsx`, `stores/session-store.ts`
- `packages/workbench/src/features/onboarding/pack-install-store.ts` (the same module-store pattern)

## What to build
- `science-work-store.ts` (zustand, module level, reset per run): `run(client, homeDir)` → phases `starting | asking | ending | ended`, `agentId`, `outcome`; constants `SCIENCE_COMMAND = "molagent:onboarding"`, label `{"pi-studio.purpose": "onboarding-science"}`. Outcome rules per S6 (dismissed = any resolved entry of the run whose response was a dismissal/cancel). Delete the agent in every outcome (errors of the delete are logged, not shown). One run at a time.
- Leftover cleanup (S7): on each connection `open`, delete agents carrying the label except the running one; pure decision `leftoverScienceAgents(agents, runningId)` + test; mounted where it runs in both the onboarding and the shell (module-level subscription like `agent-ui-store`, or a hook used by both).
- Hide labelled agents from the sessions sidebar and every session list/picker (pure filter + test).
- Tests against a fake client: answered, dismissed, missing command, create/list/send rejection, agent `error`, delete in every path.

## Acceptance criteria
- [ ] Each outcome of S6 is produced by the store against a fake client, and the agent is deleted in each.
- [ ] `leftoverScienceAgents` selects only labelled agents that are not the running one.
- [ ] Labelled agents are filtered out of the session list.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding packages/workbench/src/features/sessions packages/workbench/src/stores`
- `npx tsc -b packages/workbench`
