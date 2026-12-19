# Task 001 — Pure view, form and import modules

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`features/mcp/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-201/task-003, sprint-201/task-005

## Goal
Every decision of the MCP Servers panel that can be a pure function is one, with node tests, before any component
exists.

## Scope references
- `swe/features/mcp-servers.md` § Panel (last bullet), § Secret display, D7, D10, D11, D22, P2, P8
- `packages/protocol/src/mcp-servers.ts` (mirror, collision key), the `McpServerView` / `McpStatusSnapshot` types
- Pattern: `packages/workbench/src/features/skills/skills-presentation.ts`, `features/settings/daemon-settings-view.ts` (+ tests)
- New `packages/workbench/src/features/mcp/mcp-servers-view.ts`, `mcp-server-form.ts`, `mcp-import.ts`, each with `.test.ts`

## What to build
- `mcp-servers-view.ts`: rows from `servers` + status snapshot: transport summary (command basename + args, or URL
  host), status chip (checking, connected · N tools, needs sign-in, failed, disabled, unavailable with reason), tools
  with exposure, last error, `/mcp login <name>` hint for `needs-auth`, whether Sign out is offered (P8), whether the
  row is form-editable (`valid`), refusal code → user text (`stale`, `exists`, `invalid`, `too_large`,
  `config_unreadable`, `write_failed`, `sign_out_failed`, `spawn_failed`, `not_oauth`, `not_found`).
- `mcp-server-form.ts`: form state ⇄ Pi entry: stdio (command, args, cwd, env rows) / HTTP (URL, header rows),
  description, exposure, Advanced (timeout, protocol, `toolExposure` rows, `auth.provider`); name and transport fixed
  on edit; a kept secret row (`{kind:"set"}` not retyped) goes into `keepSecrets` and not into `entry`; a reference
  row is sent as written; validation with the mirror (+ name collision against the current list on add).
- `mcp-import.ts`: parse pasted text (object with `mcpServers`, or a bare name → entry map), validate each entry,
  classify each as new / replaces existing (opt-in, carries the current `entryHash`) / invalid with reason; build the
  one `import` request from the user's choices.

## Acceptance criteria
- [ ] Tests: a pasted Claude Desktop config with three servers, one existing → two new, one "replaces existing"; an
      invalid entry is listed with its reason and excluded; a bare map parses.
- [ ] Form round-trip: edit of an entry with one kept and one retyped secret → `keepSecrets` has only the kept key;
      `oauth` entries are flagged "edit via Paste JSON"; a collision `a_b`/`a-b` on add is an error.
- [ ] Chip and Sign-out rules covered for stdio, HTTP + header, HTTP + `auth.provider`, HTTP bare.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/mcp`, `npm run typecheck -w @av-pi-studio/workbench` (or `npx tsc -p packages/workbench --noEmit`).
