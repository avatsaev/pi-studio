# Task 003 — `McpServersService`, RPC handlers, pushes, sign-out

- **Sprint:** sprints/sprint-202-mcp-servers-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (`mcp/`, `daemon/bootstrap.ts`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002, sprint-201/task-004

## Goal
A client can list, save, patch, remove, import, set options, sign out and read status over the wire; every open
session hears about writes and finished status runs.

## Scope references
- `swe/features/mcp-servers.md` § Wire, § Reading and writing (`mutate` tail: broadcast, invalidate, status run), § Error handling (sign-out rows), D6, D21, P1, P8
- `packages/server/src/resources/skills-rpc.ts`, `pi-packages-rpc.ts` (+ tests): handler and domain-answer pattern
- `packages/server/src/daemon/bootstrap.ts` (`registerSkillsHandlers` at ~756; `piPackagesLock` at 357; broadcast to every session as `skills_changed` does)
- `packages/server/src/daemon/dev-bootstrap.ts` (whether the dev daemon registers it: yes, with the real file under its Pi home, so the panel can be checked against `npm run dev:daemon`)
- New `packages/server/src/mcp/mcp-service.ts`, `mcp-rpc.ts` (+ tests)

## What to build
- `McpServersService` (config path from `effectivePiHomeKey`, injected lock, status runner, broadcaster, and a
  `afterWrite` hook that s203/t002 fills with `reloadIdleAgents`; a no-op until then).
- After every successful write, in order: broadcast `mcp_servers_changed {reason:"mutation"}`, invalidate the status
  cache and start a run (not awaited), call `afterWrite` (not awaited), answer `{ok:true, servers}`.
- `remove` with `signOut` and an OAuth-capable entry (P8: HTTP, no `Authorization` header, no `auth.provider`): run
  `pi mcp logout <name>` first (agents' env, 30 s cap); failure → `sign_out_failed` (or `spawn_failed`), file
  unchanged. `sign_out` on a non-OAuth entry → `not_oauth`. Interpret logout's exit codes per T5.
- Status runner `onSnapshot` → broadcast `mcp_servers_status_update`.
- Handlers for the eight requests; malformed request → `{ok:false, error:"invalid"}`. Register in `bootstrap.ts`
  (production) and the dev bootstrap.
- Log lines: operation, name, outcome; never entries, args, URLs or values.

## Acceptance criteria
- [ ] Handler tests over a temp Pi home: save → file written, `mcp_servers_changed` broadcast before the response,
      status run started; remove with sign-out failing → `sign_out_failed`, entry kept; `not_oauth` for a stdio entry;
      status answers `ok:true` with `unavailable` when spawning fails.
- [ ] Bootstrap test: the eight request types are registered; `server_info.features.mcpServers` is advertised.
- [ ] `dev:daemon` answers `mcp_servers_list_request` (scoped check with the dev bootstrap test).

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/mcp packages/server/src/daemon/bootstrap.test.ts`.
