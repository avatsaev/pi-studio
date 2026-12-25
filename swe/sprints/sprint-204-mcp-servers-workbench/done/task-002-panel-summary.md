# Task 002 — Settings → MCP Servers: category, list, status, switches, remove — Summary

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Completed:** 2026-12-25
- **Status:** done

## What was implemented
- Settings category `mcp-servers` ("MCP Servers", lucide `Plug`, immediately after Extensions),
  capability-gated on `server_info.features.mcpServers` (P7), with the panel lazy-loaded and
  Settings' outside-click/Escape suppression extended to the stacked MCP Remove dialog.
- `use-mcp-servers.ts`: the list query (`rpcKeys.mcpServersList`), the status query on open
  (`rpcKeys.mcpServersStatus`), both push subscriptions (`onMcpServersChanged` invalidates the
  list, `onMcpServerStatusUpdate` replaces the status), reconnect re-list/re-status, the shared
  refusal rule (`stale` → toast + re-list; every other code → inline text at the issuing control)
  and `useMcpServerOperations` (options switch, Enabled `patch` with `expectedHash`, Test with
  `refresh: true`, P8 sign-out, remove with sign-out).
- `McpServersPanel.tsx` (+ CSS module): header with the `autoEnableCodemode` switch (absent key =
  Pi's on default), `configPath`/`logPath` (ellipsized), the `builtinDisabled` banner (D20) and the
  `config_unreadable` read-only state (message + path, D14); rows with name, transport summary,
  status chip, Enabled switch, menu (Test / Sign out per P8 / Remove; invalid rows get Remove
  only), expanding to tools with exposure, the last error and the `/mcp login <name>` hint (D6);
  the Remove dialog (ui-library `Dialog`) with **Also sign out** ticked by default when P8 offers
  sign-out (D21). Add / Paste JSON / Edit / Replace are left to task-003's dialogs.

## Files created / changed
- New: `packages/workbench/src/features/mcp/McpServersPanel.tsx` (+ `.module.css`),
  `use-mcp-servers.ts` (+ `.test.ts`).
- `packages/workbench/src/features/settings/settings-categories.ts` (+ test): the new category and
  capability.
- `packages/workbench/src/features/settings/SettingsDialog.tsx`: stacked-dialog detection.
- `packages/workbench/src/lib/connection/rpc-keys.ts`: `mcpServersList` / `mcpServersStatus` keys.
- `packages/server/docs/mcp-servers-live-results.md`: a "Re-check for sprint-204/task-002" section
  recording the live `pi mcp list --json` / `pi mcp logout` probes (T4 states `connected`,
  `disabled`, `needs-auth`; T5/P8 sign-out eligibility; Pi's absent-`autoEnableCodemode` = on
  default) re-established with the bundled Pi 1.11.0 in throwaway `PI_CODING_AGENT_DIR`s.

## Verification
- `npx vitest run packages/workbench/src/features/settings packages/workbench/src/features/mcp`
  (plus design-tokens) — 142 tests pass; full `npx vitest run packages/workbench/src` — 3348 pass.
- `npm run typecheck -w @av-pi-studio/workbench`, `npm run build:workbench` (check-dist ok),
  `npx oxfmt` on the changed files, `npm run lint` — 0 errors.
- Live Pi probes re-run by hand (see the doc section above) — results match T4/T5/P8.

## Notes
- The first browser acceptance criterion (dev daemon: category visible, Enabled switch writes the
  file, second window sees the change, damaged file shows the unreadable state) is left to the
  orchestrator's browser check.
- The full-feature doc updates (root/workbench/… AGENTS.md, fern page, changes/ fragments) are
  named in `swe/features/mcp-servers.md` § Docs to update when built but belong to the feature
  wave, not this task; nothing has been updated yet for MCP anywhere.
