# Task 003 — Mock provider: `#ext` recipes

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** test
- **Area:** packages/server (mock provider)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
The dev daemon and daemon tests can produce every extension-activity case with no Pi process.

## Context / why
Tasks 004–006 need custom messages, injected user messages, a whole turn with no `run()`, and an event before
any subscriber, deterministically. The mock already has `#ui`, `#todo`, `#tool`, `#stream` recipes.

## Scope references
- `swe/features/extension-activity-timeline.md` § Mock provider
- `packages/server/src/agent/providers/mock/mock-provider.ts` (`emit`, `subscribe`, `startTurn`, recipes)
- `packages/server/src/agent/providers/mock/tool-script.ts`, `stream-script.ts` (pattern to follow)

## What to build
- `providers/mock/ext-script.ts`: a pure parser (`parseExtScript`) like the other scripts, with
  `#ext help|custom|inject|idle|early`.
- `MockAgentSession`: `custom` and `inject` emit inside the turn (inject: a `user_message` with no
  `messageId`, then an answer); `idle` ends the turn, then after 1 s a `custom_message` and after 2 s a whole
  turn (`turn_started`, `user_message`, `assistant_message`, `turn_completed`) with no `run()` in flight;
  `early` makes the next session this client creates emit a `custom_message` from its constructor.
- The mock's `subscribe` holds events emitted before its first subscriber, as the Pi adapter does (same bound).
- `#ext help` lists the recipes.

## Out of scope
Recording (task-004).

## Acceptance criteria
- [ ] `ext-script.test.ts` covers the grammar, including a prompt that merely mentions `#ext`.
- [ ] A mock session test sees each recipe's events in order and the idle turn with no `run()` pending.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/mock`; `npm run build:server`; lint/format.

## Notes
Timers use the mock's existing delay settings so tests can shorten them.
