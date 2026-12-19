# Task 001 — Docs, fern page and changelog fragment

- **Sprint:** sprints/sprint-205-mcp-servers-close
- **Status:** backlog
- **Type:** docs
- **Area:** docs (root, packages, fern, changes)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-202/task-003, sprint-203/task-002, sprint-203/task-003, sprint-203/task-004, sprint-204/task-003, sprint-204/task-004

## Goal
Every doc the spec lists says what the code now does (docs-sync rule).

## Scope references
- `swe/features/mcp-servers.md` § Docs to update when built
- Root `AGENTS.md`: RPC families table (`mcp_servers_*` row), Pi-internals list (the Zod mirror, the `mcp.json` writer,
  the `list --json` parser, `pi-studio-reload`, the argv matcher), push families with real schemas
- `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md`, `packages/server/AGENTS.md` (new `mcp/` folder, reaper
  rule, reload), `packages/workbench/AGENTS.md` (new `features/mcp/`, nested tool rows)
- `docs/agent-stream-events.md` (`parentCallId`, hydration of nested calls without output)
- `swe/architecture/websocket-protocol.md` (drop "planned, not built"), `swe/features/daemon-performance.md` § A4 (if
  s203/t003 left anything), `swe/MAIN-SCOPE.md` row (status)
- `fern/` (a user page for MCP servers: add, Paste JSON, status, `/mcp login` in chat, secrets in `env`/`headers`),
  README.md feature list if it lists Settings categories
- `changes/README.md` format: one fragment, `type: added`, `products: [daemon, desktop]`

## Acceptance criteria
- [ ] Each listed file updated or explicitly judged unchanged in the summary.
- [ ] `node --test 'scripts/release/*-test.mjs'` passes (fragment format).

## Test / verification plan
- `node --test 'scripts/release/*-test.mjs'`; fern build/check if the repo defines one for the docs site.
