# Task 003 — Workbench: notifications as notice rows

- **Sprint:** sprints/sprint-171-extension-surfaces
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (agent UI, chat timeline)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, sprint-168/task-002

## Goal
An extension notification appears in its agent's transcript where it happened, with its line breaks; a toast
shows only when that chat is not visible (D7).

## Context / why
Today `notify` is a 4-second toast; about 10% of call sites send multi-line reports the toast loses.

## Scope references
- `swe/features/extension-surfaces.md` § Workbench (Notification row), § Behavior, § Error handling
- `packages/workbench/src/features/agent-ui/agent-ui-store.ts` (`dispatchEffects`, `notifyEffect` `:138-177`)
- `packages/workbench/src/features/agent-ui/notify-effect.ts`, `ask-placement.ts` (`placeAsksInRows`)
- `packages/workbench/src/features/chat/Timeline.tsx` (composed items, `renderComposedItem`)
- `packages/workbench/src/stores/tab-store.ts` (`isTabVisible`, `tabIds`)

## What to build
- `stores/notice-store.ts` (zustand): notices per agent `{id, level, message, createdAt}`, at most 100 per
  agent, cleared when the agent is removed; memory only.
- `notifyEffect`: append a notice; toast (today's copy, variant, duration) only when no pane shows the agent's
  chat; announcement unchanged.
- Generalise `placeAsksInRows` to any timed item (asks and notices), keeping its one invariant (rows never
  move); the timeline places notices by `createdAt`.
- `NoticeRow.tsx`: level styling (info muted, warning and error with their status-token rail), text with line
  breaks kept, cut at 12 lines with "Show all". Tokens only.
- Notices count as composed items for the fold rule (sprint 168).

## Out of scope
Status and widgets (task-004).

## Acceptance criteria
- [ ] `notice-store.test.ts` (cap, per agent, removal); placement tests for notices among rows and asks;
      `notify-effect.test.ts` toast decision by visibility.
- [ ] Browser: `#ui notify:long` with the chat visible → notice row, no toast; with another chat visible →
      toast and the row is there on switching; reload → notices gone.

## Test / verification plan
- `npx vitest run packages/workbench`; `npm run build:workbench`; lint/format; browser check on the dev daemon.
