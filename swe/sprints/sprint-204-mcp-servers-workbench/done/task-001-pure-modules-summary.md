# Task 001 — Pure view, form and import modules — Summary

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Completed:** 2026-12-25
- **Status:** done

## What was implemented
- `mcp-servers-view.ts`: pure panel row view from `McpServerView[]` + `McpStatusSnapshot` — transport
  summary (command basename + args, URL host), status chips (`checking`, `connected · N tools`,
  `needs sign-in`, `failed`, `disabled`, `unavailable` with reason; snapshot-level unavailable wins on
  every row), tools with exposure, last error, `/mcp login <name>` hint, P8 sign-out eligibility
  (valid HTTP, no `Authorization` header in any casing, no `auth.provider`), form editability
  (`valid`), secret display, and refusal code → user text for all ten codes.
- `mcp-server-form.ts`: form state from an `McpServerView` and back to a save request — stdio
  command/args/cwd/env rows and HTTP URL/header rows, description, exposure, Advanced timeout,
  protocol, `toolExposure`, `auth.provider`; name and transport fixed on edit; kept `{kind:"set"}`
  secrets go to `keepSecrets` and not `entry`, reference rows are sent as written; existing `enabled:
  false` is kept on replace; `oauth` entries carry the "custom OAuth client — edit via Paste JSON"
  flag; mirror validation plus `-`/`_` name collision check on add.
- `mcp-import.ts`: parses a pasted config (`mcpServers`) or bare name → entry map, validates names
  and entries with the shared mirror (including pasted-name collisions), classifies new / replaces
  existing (opt-in, carrying the existing `entryHash`) / invalid with reason, and builds the single
  `import` request from the rows (new always sent, replaces only when opted in, invalid excluded).

## Files created / changed
- New: `packages/workbench/src/features/mcp/mcp-servers-view.ts` (+ `.test.ts`),
  `mcp-server-form.ts` (+ `.test.ts`), `mcp-import.ts` (+ `.test.ts`).
- `packages/server/docs/mcp-servers-live-results.md`: added a 2026-12-25 re-check of T4/T5/P8 probe
  results relied on by these modules.
- `packages/workbench/package.json`: added the `typecheck` script (`tsc -p tsconfig.json --noEmit`) so
  the task's `npm run typecheck -w @av-pi-studio/workbench` verification command runs.

## Verification
- `npx vitest run packages/workbench/src/features/mcp` — 62 tests pass.
- `npm run typecheck -w @av-pi-studio/workbench` (and `npx tsc -p packages/workbench --noEmit`) — pass.
- `npm run build:workbench` — pass (`check-dist: ok`).
- `npx oxfmt` on the six new files; `npm run lint` — 0 errors (no warnings in the new files).

## Notes
- Browser checks belong to the later panel/dialog tasks and were not run here.
- T2 and T6 need a model call and were not exercised; the pure modules do not depend on them.
