# Task 002 — Settings → MCP Servers: category, list, status, switches, remove

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`features/mcp/`, `features/settings/`)
- **Priority:** P1
- **Estimated size:** L
- **Depends on:** task-001, sprint-202/task-003

## Goal
The panel lists the daemon's MCP servers with live status and lets the user enable/disable, test, sign out and remove
them, on any daemon that advertises `mcpServers` (D1, P7).

## Scope references
- `swe/features/mcp-servers.md` § Panel (Header, Rows, Remove dialog, Data), § Error handling, P7, P8, D6, D14, D20, D21
- `packages/workbench/src/features/settings/settings-categories.ts` (+ test), `SettingsDialog.tsx`
- `packages/workbench/src/features/extensions/ExtensionsPanel.tsx`, `features/skills/SkillsPanel.tsx`, `use-skills.ts` (query + push invalidation pattern)
- `packages/workbench/src/lib/connection/rpc-keys.ts`
- `@av-pi-studio/ui-library` (`Dialog`, `Switch`, menus, toasts); `features/mcp/*` pure modules from task-001
- `packages/workbench/AGENTS.md` (styling and token rules)

## What to build
- Category `mcp-servers`, label "MCP Servers", lucide `Plug`, after Extensions, hidden unless
  `server_info.features.mcpServers`.
- `use-mcp-servers.ts`: list query (key in `rpc-keys.ts`), status query (`getMcpServerStatus` on open),
  `onMcpServersChanged` → invalidate list, `onMcpServerStatusUpdate` → replace status; `stale` → toast + relist.
- `McpServersPanel.tsx`: header with the `autoEnableCodemode` switch, `configPath` and `logPath`, `builtinDisabled`
  banner, `config_unreadable` state with every write control disabled. (Add, Paste JSON, Edit and "Replace via Paste
  JSON" are task-003's: they open its dialogs.)
- Rows: name, transport summary, status chip, Enabled switch (`patch` with `expectedHash`), menu Test (`refresh:true`)
  / Sign out (P8) / Remove; expanding shows tools with exposure, last error, the `/mcp login <name>` hint. Invalid rows:
  Remove only (task-003 adds Replace).
- Remove dialog: ui-library `Dialog`, **Also sign out** ticked, shown per P8.
- Long names, paths and URLs ellipsized; tokens only, `rem` sizes.

## Acceptance criteria
- [ ] Against `npm run dev:daemon` (its own `PI_STUDIO_LISTEN` port) in a browser: category visible; a hand-written
      `mcp.json` in the dev daemon's Pi home lists; Enabled switch writes the file; a second browser window sees the
      change without reload; a damaged file shows the unreadable state with the path.
- [ ] Category test: hidden without the flag, placed after Extensions.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/settings packages/workbench/src/features/mcp`, workbench typecheck;
  the browser check above (orchestrator, after the wave).
