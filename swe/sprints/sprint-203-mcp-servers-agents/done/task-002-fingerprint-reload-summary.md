# Task 002 — Changes reach live agents by fingerprint — Summary

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Completed:** 2026-12-26
- **Status:** done

## What was implemented

`McpReloadTracker` (`packages/server/src/mcp/mcp-reload-tracker.ts`, spec § Applying changes to
agents, D15/P3): per live session a `WeakMap` state with the applied `mcp.json` fingerprint
(`ino:mtime:size` of `<agentDir>/mcp.json`, `"missing"` when absent) and the in-flight reload.

- `beforeSpawn()`/`markApplied(session, fp)` — the fingerprint is read (synchronously, see below)
  just before the spawn/resume in BOTH spawn paths (`agent-service.ts` `spawnSession` via
  `spawnOrResumeSession`, and `handleCreate`'s eager `createEagerSession`) and recorded on the
  produced session, so a write that lands while a process starts is still caught at the next
  `reloadIfChanged` (the spec's "fingerprint read just before spawn").
- `reloadIfChanged(session)` — reloads through the provider contract only
  (`AgentSession.reloadResources`, Pi's hidden `/pi-studio-reload`); one reload per session at a
  time, a caller arriving meanwhile waits for it. Whatever the attempt's outcome the fingerprint
  counts as applied (the spec's `finally`): a throw, a `false` (no command) and an absent
  `reloadResources` each mark the fingerprint and log once per attempt — the agent keeps its old
  MCP set, the next spawn (or next fingerprint change) reads the file. A session the tracker never
  saw start (import path) counts the current file as applied. Never throws. Log lines carry only
  session id/provider/error text — never the path or any file content (D7).
- `awaitReload(session)` — compaction (`slash-command-operations.ts` `compact`), shake
  (`shake-handler.ts`, inside the `shake` claim) and fork (`handleFork`) await it before they touch
  a live session.
- `reloadIdleAgents()` — the MCP service's `afterWrite` (wired in `bootstrap.ts` and
  `dev-bootstrap.ts`): every live, unclaimed, non-spawning session (injected `idleSessions` getter
  over `manager.listAll()`), with a shared `p-limit(2)` capping actual reloads at 2 at a time
  across ALL callers (spec § Limits).
- `AgentService` awaits `reloadIfChanged` between `startSession` and `executeTurn` (runAccepted), so
  a busy agent reloads before its next prompt and a prompt accepted mid-reload waits for it.
- `agent/` never imports from `mcp/`: `agent-service.ts` declares the injected interface
  (`McpReloadControl`); the tracker implements it structurally and imports only the provider
  contract from `agent/`. All four consumers (`AgentService`, `SlashCommandOperationsService`,
  `SessionOperationsService`, `registerShakeHandlers`) take it as an optional dep; a minimal harness
  without it never reloads.
- Shutdown: the fingerprint read before the spawn must not yield to the thread pool (a prompt's
  answer would otherwise overtake the attach), so the tracker reads it via a new
  `fingerprintSync` (`mcp-config.ts`) under a resolved promise; and `AgentManager.closeAll()` now
  awaits in-flight spawns (bounded by a 2 s grace, `AGENT_SPAWN_CLOSE_GRACE_MS`) before snapshotting
  live sessions — without it, a session attached during shutdown survived the daemon (found via
  `shutdown.test.ts`, which failed with the pre-spawn `await` until both fixes landed).

Live fact for this task re-established against the bundled Pi 1.11.0 (no model key; throwaway home
`/tmp/mcp203t2b`): with the REAL `maintenance.ts`/`figures.ts` loaded as the daemon loads them, a
`mcp.json` change followed by `prompt "/pi-studio-reload"` acked `handled`, and the very next `/mcp`
showed BOTH servers `connected` — the ack means the reload is done. Recorded with the commands and
output in `packages/server/docs/mcp-servers-live-results.md` § T2 "re-established for
sprint-203/task-002". No Pi contradiction with the design.

## Files created / changed

- packages/server/src/mcp/mcp-reload-tracker.ts (new: `McpReloadTracker`, `MCP_RELOAD_CONCURRENCY`)
- packages/server/src/mcp/mcp-reload-tracker.test.ts (new: 13 unit tests)
- packages/server/src/mcp/mcp-config.ts (`fingerprintSync`)
- packages/server/src/agent/agent-service.ts (`McpReloadControl`, `mcpReload?` deps, pre-spawn
  fingerprint in both spawn paths, `reloadIfChanged` between `startSession` and `executeTurn`)
- packages/server/src/agent/slash-command-operations.ts (compaction + fork await the in-flight reload)
- packages/server/src/agent/shake-handler.ts (shake awaits the in-flight reload inside its claim)
- packages/server/src/agent/session-operations.ts (`mcpReload?` dep for forced resumes)
- packages/server/src/agent/agent-manager.ts (+ test: `closeAll` awaits in-flight spawns, 2 s grace)
- packages/server/src/daemon/bootstrap.ts, dev-bootstrap.ts (tracker wiring, `afterWrite`, injection)
- packages/server/src/agent/mcp-reload.test.ts (new: 11 mock-provider daemon-level tests)
- packages/server/docs/mcp-servers-live-results.md (§ T2 re-established for task-002)
- Task file moved to done/ with status done (this file beside it).

## Build & test results

- `npm ci`, `npm run build` — pass (before and after the changes).
- `npx tsc -b packages/server`, `npm run build:server` — pass.
- `npx vitest run packages/server` — 2951/2952 pass; the single failure is
  `daemon/bootstrap.test.ts`'s title-broadcast test, verified identical on the untouched tree
  (`git stash` re-run) and not edited, per the run rules.
- `npx vitest run packages/server/src/agent packages/server/src/mcp packages/server/src/daemon` —
  1671/1672 (same single pre-existing failure). `npx vitest run packages/server/src/agent` alone:
  85 files / 1230 tests pass.
- `npm run lint` — 0 errors, 43 warnings (all pre-existing; none in changed files).
- `npx oxfmt` on all changed files — clean.
- Live probe: `timeout 90 node /tmp/mcp203t2b/probe.mjs` (throwaway `/tmp/mcp203t2b` home; commands
  and results recorded in the results doc).

## Acceptance criteria

- [x] Mock-provider tests (`agent/mcp-reload.test.ts`): a write reloads an idle live agent once per
      change (and never again while the file is unchanged); a running agent is reloaded before its
      next prompt, never during its turn (sweep skips claimed agents; order `run → reload → run`);
      three writes during a turn → one reload; a prompt arriving during a gated reload waits for it
      and joins it (no second attempt); a deferred draft is not spawned by the idle sweep (and its
      first spawn reads the file as it is); 4 idle agents reloading concurrently never exceed 2 at
      once.
- [x] A hand edit (fingerprint change without a daemon write) reloads at the next prompt, before
      the turn (`order === ["reload", "run"]`).
- Tracker rules pinned in `mcp/mcp-reload-tracker.test.ts`: one reload per session (concurrent
  callers join), `awaitReload` semantics, failure/`false`/absent each count as applied and log once,
  sweep cap 2, `beforeSpawn` fingerprint shape.

## Not checked here

- Browser checks: none exist for this task (no client surface changed; nothing new on the wire).
- The tracker's behaviour against a REAL Pi daemon end to end (a write → idle Pi agent reloads →
  `/mcp`-visible tools) is covered by the real-Pi `reloadResources` tests + the recorded live probe,
  but a full `pi` provider daemon run was not executed here (no model key needed for the probe; a
  full dev-daemon browser check is left to the orchestrator).

## Follow-ups / TODO(verify)

- `swe/features/mcp-servers.md` § TODO(verify) T2 can now be ticked (the § T2 "re-established"
  findings complete it); PLAN.md and the spec status lines were not edited here.
- `packages/server/AGENTS.md` per-file lines could gain `mcp/mcp-reload-tracker.ts` and mention
  `McpReloadControl` in `agent-service.ts` (left to the orchestrator, matching task-001/004's
  precedent).
- task-003 (reaper matcher) is untouched; the `enabledStdioEntries` fingerprint cache it builds on
  is unchanged.
