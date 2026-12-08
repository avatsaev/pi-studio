# Task 003 — Double-Esc stops a turn or compaction

- **Sprint:** sprints/sprint-175-agent-status-line
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
Esc arms a stop for 3 s; a second Esc interrupts the turn or cancels the compaction.

## Scope references
- `swe/features/agent-status-line.md` § Behavior (Esc), § Error handling (menu open)
- `packages/workbench/src/features/chat/Composer.tsx` `handleKeyDown`, `handleStop`; `StatusLine.tsx` (armed text)

## What to build
- Replace the compacting branch's immediate cancel with `escStop`; same rule while running.
- Armed state per session, shown by the line; cleared when the agent leaves running/compacting.
- Esc with the `/` menu open still only closes the menu.
- Stop goes through the existing `handleStop` path (interrupt / `cancelCompaction`).

## Out of scope
- A global Esc outside the composer.

## Acceptance criteria
- [ ] One Esc shows `Press Esc again to stop`; a second within 3 s stops; after 3 s a single Esc only re-arms.
- [ ] Double Esc cancels a running `/compact`.
- [ ] With the slash menu open Esc closes it and does not arm.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
