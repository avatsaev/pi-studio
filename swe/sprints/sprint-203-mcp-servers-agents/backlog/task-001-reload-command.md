# Task 001 — Hidden `pi-studio-reload` and `reloadResources` on the provider contract

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent providers)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-201/task-002

## Goal
A live Pi process can be told to re-read its resources (MCP config included) without a restart (D15).

## Context / why
RPC mode has no reload command; an extension command's `ctx.reload()` does it. The pattern is the hidden
`pi-studio-refresh-models` command sent by `PiAgentSession.reloadModels`. **Gate:** if s201/t002 found T2 unsafe, this
task changes to: no command, `reloadResources` absent, and the spec/D15 states "applies to agents started after the
change" — confirm with the owner before building either variant.

## Scope references
- `swe/features/mcp-servers.md` § Applying changes to agents (last paragraph), § Provider contract, D15
- `packages/server/docs/mcp-servers-live-results.md` T2
- `packages/server/src/agent/providers/pi/builtin-extensions/maintenance.ts:430` (`pi-studio-refresh-models`)
- `packages/server/src/agent/providers/pi/agent.ts` (`reloadModels`: `get_commands` check, prompt, ack handling)
- `packages/server/src/agent/provider-contract.ts`, `packages/server/src/agent/providers/mock/mock-provider.ts`
- `packages/server/src/agent/providers/pi/builtin-extensions/maintenance.pi.test.ts` (real-Pi test pattern)

## What to build
- `maintenance.ts`: register hidden `pi-studio-reload`; handler `await ctx.reload(); return;`.
- `PiAgentSession.reloadResources(): Promise<boolean>`: when `get_commands` lists the command, send it as a prompt and
  resolve `true` once Pi acks it handled; `false` when the command is absent. The ack arrives after `ctx.reload()`
  has finished; RPC sends no `session_start` or `session_shutdown` event, so do not wait for one (decided 2026-12-25). The command name is a constant duplicated in `agent.ts` with an equality test (as for
  refresh-models).
- Contract: optional `reloadResources?(): Promise<boolean>`. Mock provider: resolves `true`, counts calls (for
  s203/t002 tests).
- Whatever Pi does send over RPC during the reload must not reach the timeline as rows or flip the agent status; the
  figures/todos/maintenance recorders keep working.

## Acceptance criteria
- [ ] Real-Pi test (`*.pi.test.ts`, the existing gating): after `reloadResources()` with a changed `mcp.json` the new
      server's tools are listed by `/mcp`; a following `show_figure` and `todo` call still produce their rows.
- [ ] Unit test: absent command → `false`, no prompt sent; constant equality test.

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/agent/providers/pi` (real-Pi tests where the
  environment allows; else record that they were skipped).
