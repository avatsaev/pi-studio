# Task 005 — Client facade for MCP servers

- **Sprint:** sprints/sprint-201-mcp-servers-wire-proofs
- **Status:** backlog
- **Type:** feature
- **Area:** packages/client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-004

## Goal
`PiStudioClient` exposes the MCP family so the workbench never builds raw messages (invariant 9).

## Scope references
- `swe/features/mcp-servers.md` § Client
- `packages/client/src/pistudio-client.ts` (+ `.test.ts`): the skills / Pi packages methods and their push subscriptions as the pattern
- `packages/client/src/daemon-client.ts` (push dispatch, if new members need routing)
- `packages/client/src/index.ts`

## What to build
`hasMcpServersCapability()`, `listMcpServers()`, `saveMcpServer(req)`, `patchMcpServer(req)`, `removeMcpServer(req)`,
`importMcpServers(req)`, `setMcpServerOptions(req)`, `signOutMcpServer(name)`, `getMcpServerStatus({refresh?})` with a
100 s RPC timeout, `onMcpServersChanged(handler)`, `onMcpServerStatusUpdate(handler)` (each returns an unsubscribe).
Domain refusals (`ok:false`) resolve; only `rpc_error`/transport failures reject.

## Acceptance criteria
- [ ] Tests over the in-memory transport: a refusal resolves with its `error`; `getMcpServerStatus` uses the 100 s
      timeout; both push handlers fire and unsubscribe.
- [ ] Exported types re-exported from the package root.

## Test / verification plan
- `npx tsc -b packages/client`, `npx vitest run packages/client/src/pistudio-client.test.ts`.
