# Task 001 — Hidden `pi-studio-reload` and `reloadResources` on the provider contract — Summary

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Completed:** 2026-12-25
- **Status:** done

## What was implemented

The built-in maintenance extension registers the hidden `pi-studio-reload` command; its handler is
exactly `await ctx.reload(); return;` (swe/features/mcp-servers.md § Applying changes to agents, D15).
`PiAgentSession.reloadResources()` mirrors `reloadModels`: it asks `get_commands` once (memoized,
error-clearing on failure), sends `/pi-studio-reload` as a correlated `prompt` only when the process
lists the command, and resolves `true` on Pi's `handled` ack — which arrives after `ctx.reload()` has
finished — and `false` when the command is absent. Nothing waits for a `session_start`/
`session_shutdown` event: per the 2026-12-25 owner decision recorded in
`packages/server/docs/mcp-servers-live-results.md` § T2, RPC forwards neither (they go through the
extension runner), so the ack is the done signal. `listCommands` now hides BOTH daemon commands from
the user's list. The contract gains optional `reloadResources?(): Promise<boolean>` (spec § Provider
contract wording); the mock provider resolves `true` and counts calls in a public
`reloadResourcesCalls` for sprint-203/task-002's `reloadIfChanged` tests.

Live facts established against the bundled Pi 1.11.0 (recorded in
`packages/server/docs/mcp-servers-live-results.md` § T2 "completed"): the reload emits NO RPC event at
all (nothing reaches the timeline, no status flip); `/mcp` after a reload with a changed `mcp.json`
lists the new server with its tool count; `show_figure` and the curated `rpiv-todo` `todo` tool still
produce their rows after a reload; the maintenance shake still runs after a reload; a reload sent
during an active run still acks `handled` while NOT reloading (Pi's `extension_error`: "Wait for the
current response to finish") — a caller must only reload unclaimed agents, which the spec's
`reloadIfChanged` already requires (noted on `reloadResources`'s doc comment for task-002).

## Files created / changed

- packages/server/src/agent/providers/pi/builtin-extensions/maintenance.ts (`RELOAD_COMMAND`, registration)
- packages/server/src/agent/providers/pi/agent.ts (`RELOAD_COMMAND` copy, `hasReloadCommand`, `reloadResources`, `listCommands` filter)
- packages/server/src/agent/provider-contract.ts (optional `reloadResources?()` on `AgentSession`)
- packages/server/src/agent/providers/mock/mock-provider.ts (+ test: resolves `true`, counts calls)
- packages/server/src/agent/providers/pi/pi-adapter.test.ts (`reloadResources` describe: sends once listed + memoized `get_commands`, absent → `false` with no prompt)
- packages/server/src/agent/providers/pi/builtin-extensions/maintenance.test.ts (constant-equality test extended to `RELOAD_COMMAND`)
- packages/server/src/agent/providers/pi/builtin-extensions/maintenance.pi.test.ts (real-Pi: shake still runs after the reload; ack `handled`; session unchanged)
- packages/server/src/agent/providers/pi/reload-resources.pi.test.ts (new real-Pi test through `PiAgentSession.reloadResources`: silence during reload, `/mcp` lists the added server, figure + todo rows after the reload; installs `npm:@juicesharp/rpiv-todo` like the sync executor)
- packages/server/docs/mcp-servers-live-results.md (§ T2 completed: commands, findings, caveat)

## Build & test results

`npx tsc -b packages/server` and `npm run build:server` pass; `npm run lint` 0 errors (43 pre-existing
warnings, none in the changed files); `npx oxfmt` clean on the changed files; `npx vitest run
packages/server/src/agent` 84 files / 1219 tests pass (includes the new real-Pi tests, ~2 s and ~4 s).

## Acceptance criteria

- [x] Real-Pi test: after `reloadResources()` with a changed `mcp.json` the new server's tools are
      listed by `/mcp` (`reload-resources.pi.test.ts`); a following `show_figure` and `todo` call
      produce their rows (`tool_call` details + figure snapshot on disk + `rpiv-todo-state` entry,
      `readTodos` non-empty).
- [x] Unit test: absent command → `false`, no prompt sent; constant equality test
      (`pi-adapter.test.ts`, `maintenance.test.ts`).

## Not checked here

- Browser checks: none exist for this task (no client surface changed).
- The registry-dependent step of the new real-Pi test is `pi install npm:@juicesharp/rpiv-todo`
  (~1 s, registry.npmjs.org), the same command the daemon's sync executor runs; everything else is local.

## Follow-ups / TODO(verify)

- sprint-203/task-002 builds `reloadIfChanged`/`reloadIdleAgents` on `reloadResources`; it must respect
  the busy-reload caveat above (only unclaimed agents, and never during a run).
- `swe/features/mcp-servers.md` § TODO(verify) T2 can be ticked with the § T2 "completed" findings
  (left to the orchestrator; the spec was not edited here).
- `packages/server/AGENTS.md` per-file lines for `agent.ts` / `maintenance.ts` may want the reload
  command mentioned beside refresh-models (not edited here).
