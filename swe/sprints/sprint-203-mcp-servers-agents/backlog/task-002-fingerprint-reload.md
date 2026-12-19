# Task 002 — Changes reach live agents by fingerprint

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent service, mcp)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, sprint-202/task-003

## Goal
After a change to `mcp.json` (daemon write or hand edit), each live agent reloads once: idle ones right away, busy
ones before their next prompt (D15, P3).

## Scope references
- `swe/features/mcp-servers.md` § Applying changes to agents (pseudocode), § Error handling (change while running, reload fails, prompt during reload), § Limits, P3
- `packages/server/src/agent/agent-service.ts` (`startSession`, `executeTurn` ~736–745; compaction, shake and fork entry points)
- `packages/server/src/agent/model-catalogue.ts` (`reloadIfChanged`, the fingerprint pattern)
- `packages/server/src/mcp/mcp-config.ts` (`fingerprint()`), `mcp-service.ts` (`afterWrite` hook)
- `packages/server/src/daemon/bootstrap.ts` (wiring)

## What to build
- A small `McpReloadTracker` (in `mcp/`, taking sessions through the provider contract only): per session the applied
  fingerprint (set just before spawn/attach) and the in-flight reload; `reloadIfChanged(session)` per spec; a failure
  counts as applied and is logged once per agent.
- `AgentService`: await `reloadIfChanged` after `startSession` and before `executeTurn`; compaction, shake and fork
  on a live session await an in-flight reload first. `agent/` keeps importing only the contract: the tracker is
  injected as a function/interface.
- `reloadIdleAgents()` as the service's `afterWrite`: every managed agent with a live session that is not claimed or
  spawning, concurrency 2.
- Sessions without `reloadResources` (or when it answers `false`) are left alone; the next spawn reads the file.

## Acceptance criteria
- [ ] Mock-provider tests: a write reloads an idle live agent once; a running agent reloads before its next prompt,
      not during its turn; three writes during a turn → one reload; a prompt arriving during a reload waits for it; an
      agent without a process is not spawned; never more than 2 reloads at once.
- [ ] A hand edit (fingerprint change without a daemon write) reloads at the next prompt.

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/mcp` plus a new `packages/server/src/agent/mcp-reload.test.ts`
  (mock provider, the style of `one-turn-at-a-time.test.ts`) and the existing `compact-handler.test.ts`, `shake-handler.test.ts`, `fork-title.test.ts`.
