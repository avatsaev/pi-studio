# Task 005 — Daemon: live "(auto)" divider, hide held-back compactions

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server / agent
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-004, sprint-191/task-004, sprint-191/task-005

## Goal
An automatic shake appears live as a divider, and compactions the extension cancelled leave no
"Compaction canceled" row.

## Scope references
- `swe/features/context-shake.md` § Automatic maintenance (live divider, busy state), § TODO(verify)
  T7, T10 (answers from task-001)
- `packages/server/src/agent/session-recorder.ts`, `providers/pi/event-mapper.ts`, `agent-service.ts`

## What to build
- On a committed `pi-studio-shake` entry with `auto: true` (via `entry_appended` or task-001's
  alternative), append a `compaction` row (`method: "shake"`, `reason: "threshold"`); no busy state.
- Drop the `compaction` rows Pi emits for a `threshold` compaction the extension cancelled (identified
  per task-001's findings); keep real cancels (user Stop) and overflow rows.

## Acceptance criteria
- [ ] Event-mapper / recorder tests with captured Pi event sequences from task-001: auto shake → one
      divider; held-back threshold compaction → no row; overflow and manual compactions unchanged.

## Test / verification plan
- `npx vitest run packages/server/src/agent`; `npm run build:server`.
