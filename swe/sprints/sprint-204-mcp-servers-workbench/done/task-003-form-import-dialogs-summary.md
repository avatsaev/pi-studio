# Task 003 — Add/edit form and Paste JSON dialogs — Summary

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Completed:** 2026-12-25
- **Status:** done

## What was implemented
- `McpServerFormDialog.tsx` (+ CSS module): the add/edit dialog over `mcp-server-form.ts`'s
  field state — transport select and name on add only (both fixed/disabled on an edit, D22);
  stdio command, per-argument rows, cwd and env rows, or HTTP URL and header rows; description
  and exposure above a collapsed Advanced section (timeout, protocol, `toolExposure`
  pattern+exposure rows, `auth.provider` from `useProviderAuthList`, HTTP only). Kept stored
  secrets display "set" and are sent in `keepSecrets` unless retyped (D7); reference rows show
  as written; the secrets-belong-in-env/headers note and, for `oauth` entries, the
  "custom OAuth client — edit via Paste JSON" note (D10) render in the dialog. Inline
  validation from the shared mirror per field; daemon refusals show inline, `stale` toasts,
  re-lists and closes the dialog.
- `McpImportDialog.tsx` (+ CSS module): textarea parsed live with `parseMcpImport`
  (whole `mcpServers` config or a bare name → entry map), preview rows New / Replaces existing
  with a per-row Replace checkbox / Invalid with the mirror's reason, and one Import button
  sending a single `mcp_servers_import_request` (D11). Refusals inline; stale toasts + re-lists
  + closes. Also opened from an invalid row's "Replace via Paste JSON" with that name
  pre-filled (`mcpImportReplacePrefill`).
- `McpServersPanel.tsx`: header toolbar with Add… and Paste JSON… (disabled while an operation
  runs or the config is unreadable, D14); row menu gains Edit… on valid rows and
  "Replace via Paste JSON…" on invalid rows (which keep only Remove); both dialogs are mounted
  per open target like the Remove dialog.
- `use-mcp-servers.ts`: `save` / `importServers` operations (`mcp_servers_save_request` /
  `mcp_servers_import_request` through the SDK, one operation at a time, `stale` → toast +
  re-list per the shared refusal rule, post-write rows applied to the visible list until the
  daemon's push re-lists), plus the pure `mcpWriteDialogCloses` / toast-text helpers.
- Pure-module additions (node-tested): row edit helpers for args/env/headers/toolExposure and
  `mcpAuthProviderOptions` in `mcp-server-form.ts`; `mcpImportReplacePrefill` and
  `reparseMcpImport` (keeps per-row Replace opt-ins across an edit of the pasted text) in
  `mcp-import.ts`; `McpSavePayload`/`McpImportRequestPayload` now typed with the wire schema's
  passthrough index signature so the SDK accepts them.

## Live probe recorded
- `packages/server/docs/mcp-servers-live-results.md` gained a "Re-check for sprint-204/task-003"
  section: `pi mcp list --json` (Pi 1.11.0, throwaway `PI_CODING_AGENT_DIR=/tmp/mcp204t3/agent`)
  accepted every entry exactly as the form/import build them (stdio command/args/cwd/env with a
  `${NAME}` reference, exposure alias `codemode-deferred`, timeout, protocol, `toolExposure`,
  `enabled:false`; HTTP url/headers with `auth.provider` and an `oauth` block; a bare import row)
  with `errors: []` — the mirror matches Pi for everything the dialogs send, so Pi does not
  contradict the design. T2/T6 are not relied on by this task.

## Files created / changed
- New: `packages/workbench/src/features/mcp/McpServerFormDialog.tsx` (+ `.module.css`),
  `McpImportDialog.tsx` (+ `.module.css`).
- Changed: `McpServersPanel.tsx` (+ `.module.css` toolbar), `use-mcp-servers.ts` (+ test),
  `mcp-server-form.ts` (+ test), `mcp-import.ts` (+ test),
  `packages/server/docs/mcp-servers-live-results.md`.
- Task moved: `backlog/task-003-form-import-dialogs.md` → `done/` (Status: done) + this summary.

## Verification
- `npm run typecheck -w @av-pi-studio/workbench` — pass.
- `npx vitest run packages/workbench/src/features/mcp packages/workbench/src/features/settings
  packages/workbench/src/design-tokens.test.ts` — 155 pass (17 new/extended for this task);
  full `npx vitest run packages/workbench/src` — 3361 pass.
- `npm run build:workbench` (vite + check-dist) — pass; `npx oxfmt` on the changed files — pass;
  `npm run lint` — 0 errors (44 pre-existing warnings, none in changed files).
- Live Pi probe as recorded above — pass.

## Notes
- The browser acceptance criterion (dev daemon: add a stdio server with an env secret → file at
  0600; reopen Edit → "set"; save without retyping keeps the value; a pasted three-server config
  with one opted-in existing row → one write; an `oauth` entry keeps its block) is left to the
  orchestrator's browser check, per the task's verification plan.
