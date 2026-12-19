# Task 004 — MCP tool titles, badge and nested calls in the chat

- **Sprint:** sprints/sprint-204-mcp-servers-workbench
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (timeline, chat rows)
- **Priority:** P2
- **Estimated size:** M
- **Depends on:** sprint-201/task-004

## Goal
MCP tool cards read `<server> › <tool>` with an MCP badge, and calls a `codemode` script makes appear inside its card
(D17, P6).

## Scope references
- `swe/features/mcp-servers.md` § Timeline (Workbench), P6
- `packages/workbench/src/timeline/tool-mapping.ts` (`toolLabel` — the spec's "`toolTitle`" — and `toolBadge`, + test)
- `packages/workbench/src/timeline/row-model.ts`, `timeline/window.ts` (`ToolRow`), `features/chat/rows/ToolCard.tsx`, `features/chat/Timeline.tsx`
- `docs/agent-stream-events.md` (wire meaning of `parentCallId`)

## What to build
- `ToolRow.parentCallId` from the stream event.
- Row grouping (pure, tested): a row whose parent row is present is moved into the parent's children, order kept; a row
  whose parent is unknown stays flat; ephemeral partial updates of a child update the child.
- `ToolCard`: children render in the body as a collapsible list headed by the call count.
- `toolLabel`: `mcp__<server>__<tool>` → `<server> › <tool>` (split at the first `__` after the prefix); `toolBadge`:
  `MCP` for those names and for `list_mcp_resources`, `list_mcp_resource_templates`, `read_mcp_resource`.

## Acceptance criteria
- [ ] Unit tests: grouping (known parent, unknown parent, child before parent arrives, hydrated children without
      output), label split for `mcp__a__b__c` → `a › b__c`, badge cases.
- [ ] Browser check (orchestrator, s205/t002): a live codemode turn shows nested cards, and so does the reopened agent.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline`, workbench typecheck.
