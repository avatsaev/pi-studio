# Task 004 — Alt+] / Alt+[ cycle favourites

- **Sprint:** sprints/sprint-178-model-favourites
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, sprint-176/task-004

## Goal
Switch to the next or previous favourite from the keyboard.

## Scope references
- `swe/features/model-favourites.md` § Public contract (Shortcuts), § Behavior, § Error handling
- `packages/workbench/src/hooks/use-shortcuts.ts`; the model switch now in `Composer.tsx` (`onModelChange`) moves to a shared action (e.g. `features/chat/switch-model.ts`) both call

## What to build
- Match `event.code` `BracketRight`/`BracketLeft` with `altKey` only; ignore when focus is in a terminal, the active tab is not a chat, or the agent is compacting; `preventDefault` so no character is typed.
- Switch through the same path as the menu; a brief `Model: <label>` note near the model button.

## Out of scope
- Changing other shortcuts.

## Acceptance criteria
- [ ] Alt+] / Alt+[ cycle and wrap in Chrome, Firefox, the desktop webview, and on macOS with Option; no character inserted.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.

## Notes
Depends on sprint-176/task-004 because both edit `Composer.tsx`.
