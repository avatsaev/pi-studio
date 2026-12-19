# Task 003 — Add/edit form and Paste JSON dialogs

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (`features/mcp/`)
- **Priority:** P1
- **Estimated size:** L
- **Depends on:** task-001, task-002

## Goal
Users add and edit servers through a form and import a pasted config with a per-server preview (D10, D11, D22).

## Scope references
- `swe/features/mcp-servers.md` § Panel (Form, Paste JSON), D7, D10, D11, D22, P2
- `packages/workbench/src/features/mcp/mcp-server-form.ts`, `mcp-import.ts` (task-001), `McpServersPanel.tsx` (task-002: add the header's Add and Paste JSON buttons, the row menu's Edit, and Replace via Paste JSON on invalid rows)
- `packages/workbench/src/hooks/use-provider-auth-list.ts` (`auth.provider` choices)
- Pattern: `packages/workbench/src/features/skills/InstallSkillDialog.tsx`
- New `McpServerFormDialog.tsx`, `McpImportDialog.tsx` (+ CSS modules)

## What to build
- Form dialog: transport choice (add only), name (add only), stdio command/args/cwd/env rows or HTTP URL/header rows,
  description, exposure; collapsed Advanced: timeout, protocol, `toolExposure` rows, `auth.provider` (HTTP only).
  Kept secrets display "set" until retyped; references shown as written; a note that secrets belong in `env`/`headers`;
  "custom OAuth client — edit via Paste JSON" for entries with `oauth`. Inline validation from the mirror; refusals
  from the daemon shown inline (`stale` → toast + relist + close).
- Paste JSON dialog: textarea, preview list (new / replaces existing with a per-row checkbox / invalid with reason),
  Import sends one request; also opened from an invalid row's "Replace via Paste JSON" with that name pre-filled.

## Acceptance criteria
- [ ] Browser check on the dev daemon: add a stdio server with one env secret → file holds it at 0600; reopen Edit →
      secret shows "set"; save without retyping keeps the value on disk; a pasted three-server config with one existing
      row opted in → all three written in one write.
- [ ] An entry with `oauth` saved from the form keeps its `oauth` block on disk.

## Test / verification plan
- Workbench typecheck, `npx vitest run packages/workbench/src/features/mcp`; the browser checks (orchestrator).
