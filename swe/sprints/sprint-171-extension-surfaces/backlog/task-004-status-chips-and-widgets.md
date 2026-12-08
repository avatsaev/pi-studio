# Task 004 — Workbench: status chips and widget blocks

- **Sprint:** sprints/sprint-171-extension-surfaces
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (status bar, chat panel)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002

## Goal
Extension status entries show as chips in the status bar for the session on screen, and string widgets show
above or below the composer.

## Context / why
29 of 76 surveyed extensions call `setStatus`; the daemon and SDK keep it but nothing renders it. Same for
string `setWidget`.

## Scope references
- `swe/features/extension-surfaces.md` § Workbench (Status, Widget), § Error handling
- `packages/workbench/src/features/agent-ui/agent-ui-store.ts` (header note "Retained surfaces are
  deliberately not exposed", `stableList`)
- `packages/workbench/src/features/workspace/StatusBar.tsx` (segments), `StatusBar.module.css`
- `packages/workbench/src/features/chat/ChatPanel.tsx` (`Timeline`, `TodoPanel`, `Composer` order)

## What to build
- `useAgentUiStatus(agentId)` and `useAgentUiWidgets(agentId, placement)` over the SDK selectors, cached for
  stable references; replace the header note.
- Status bar: chips after the existing segments for the active session's agent; one line (breaks → spaces),
  ellipsised at 24 characters, full text in `title`; at most 4, then a `+N` chip whose `title` lists the rest.
- `features/chat/ExtensionWidgets.tsx`: one block per widget in key order; `aboveEditor` between `TodoPanel`
  and `Composer`, `belowEditor` under `Composer`; monospace, `white-space: pre`, horizontal scroll, 10 lines
  then "Show N more lines"; empty `lines` renders nothing.
- Tokens only.

## Out of scope
`setTitle` (not rendered).

## Acceptance criteria
- [ ] Hook tests for stable references; a pure helper test for chip overflow and one-line text.
- [ ] Browser: `#ui status`, `#ui status:clear`, `#ui widget`, `#ui widget:below`, `#ui widget:long`,
      `#ui widget:clear`; switching sessions swaps chips and widgets; reconnect brings them back.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; lint/format; browser check on the dev daemon.

## Notes
Can run beside task-003.
