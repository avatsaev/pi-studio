# Task 004 — Copy on assistant and user rows

- **Sprint:** sprints/sprint-177-copy-actions
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Copy a whole message from its row.

## Scope references
- `swe/features/timeline-copy-actions.md` § Public contract (rows), § Behavior
- `packages/workbench/src/features/chat/rows/AssistantRow.tsx`, `UserRow.tsx` (beside Fork), `RowShell.tsx` if the action slot lives there

## What to build
- Hover and focus-within action **Copy** (`aria-label="Copy message"`) copying the row's own Markdown / prompt text.
- Each assistant text row copies only itself.

## Out of scope
- A separate turn copy.

## Acceptance criteria
- [ ] Assistant and user rows copy their own text; the user row's Copy sits beside Fork; reachable by Tab.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
