# Task 001 — Pure `deriveStatusLine` and phrase table

- **Sprint:** sprints/sprint-175-agent-status-line
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
One pure function decides what the status line shows for an agent at a given moment.

## Scope references
- `swe/features/agent-status-line.md` § Public contract, § Behavior, § Error handling & edge cases
- `packages/workbench/src/features/chat/status-line.ts` (new), `status-line.test.ts` (new)
- Inputs from `packages/workbench/src/timeline/reducer.ts` row types, `stores/session-store.ts` status

## What to build
- `deriveStatusLine(input): StatusLine` with the four kinds (`hidden`, `working`, `compacting`, `waiting`).
- Phrase from the newest running row of the current turn per the spec's table (shell/edit/write/read/search/other tool, reasoning, text); shell `<cmd>` = first line.
- Precedence: waiting > compacting > working; hidden when idle/error with no dialog.
- `formatElapsed(ms): string` → `m:ss`.
- `escStop(state, now): {action: 'arm'|'stop'|'none', armedUntil?}` — the 3 s double-Esc rule as a pure step.

## Out of scope
- Rendering, Esc wiring, removal of the sweep.

## Acceptance criteria
- [ ] Unit tests cover every phrase-table row, each precedence rule, parallel tool calls (newest wins), a finished tool falling back to `Thinking`, `formatElapsed` boundaries, and the arm/stop/expire cycle of `escStop`.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
