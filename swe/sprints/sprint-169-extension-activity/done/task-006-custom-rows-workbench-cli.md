# Task 006 — Workbench and CLI show custom messages

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** done progress — workbench part done (see task-006-workbench-part-summary.md); CLI part open
- **Type:** feature
- **Area:** packages/workbench (timeline), packages/cli
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
A custom message renders in the chat as markdown under its `[customType]` label, and the CLI prints it.

## Context / why
The daemon sends `custom_message` from task-004 on; without a reducer case the workbench drops it
(`default: return state`).

## Scope references
- `swe/features/extension-activity-timeline.md` § Shared helper, workbench, CLI
- `packages/workbench/src/timeline/reducer.ts` (`applyEvent` switch `:376-404`), `timeline/row-model.ts`
- `packages/workbench/src/features/chat/Timeline.tsx` (`renderRow`), `features/chat/rows/` (`RowShell`,
  `UserRow.tsx` for images), `timeline/markdown.tsx` (`Markdown`), `timeline/InlineImage.tsx`
- `packages/cli/src/agent-commands.ts` (`formatEvent` `:83-120`, history rendering `:445+`)

## What to build
- Row model: `CustomRow {kind: "custom", id, customType, text, images?, timestamp?}`; reducer case appends one
  and finalizes streaming rows like other non-text rows.
- `rows/CustomMessageRow.tsx`: rail disc with a muted icon (e.g. `Puzzle`), `[customType]` label in a muted
  monospace caption, body through `Markdown` (asset base, pane and cwd wiring as `AssistantRow`), images as in
  `UserRow`. Tokens only in CSS.
- CLI: `[<customType>] <text>` in live output and in fetched history.

## Out of scope
Folding custom rows (they stay open; the fold rule covers tool and thinking rows only).

## Acceptance criteria
- [ ] Reducer test: a custom event makes one row between the rows around it; images kept.
- [ ] CLI test: live and history formatting.
- [ ] Browser check with `#ext custom` and `#ext idle` against the dev daemon, light and dark.

## Test / verification plan
- `npx vitest run packages/workbench/src/timeline packages/cli`; `npm run build:workbench`, `npm run build:cli`;
  lint/format.

## Notes
Can run beside task-002–005 once task-001 is done.
