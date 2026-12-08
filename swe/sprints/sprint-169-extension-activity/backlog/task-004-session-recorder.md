# Task 004 — One recorder per attached session

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** refactor
- **Area:** packages/server (agent service, compaction, steering, bootstraps)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-003

## Goal
Every event a session emits is recorded and sent, whenever it emits it, through one subscription per
attached session; a client's own prompt and steers still show once.

## Context / why
Today `executeTurn` subscribes only for the length of `run()` and the compaction handler for the length of
`compact()`, so anything outside those windows is dropped (P4, P5). Pi echoes every user message it adds,
expanding `/template` and skill prompts first, so the client's own rows need echo matching.

## Scope references
- `swe/features/extension-activity-timeline.md` § One recorder per attached session, § Echo matching,
  § Error handling
- `packages/server/src/agent/agent-service.ts` (`appendStreamEvent`, `timelineFor`, `beginTurn`,
  `executeTurn` `:742-805`, `hasTurn`)
- `packages/server/src/agent/stream-delta-batcher.ts`
- `packages/server/src/agent/session-operations.ts` (`handleSteer` `:121-146`)
- `packages/server/src/agent/slash-command-operations.ts` (`compact` `:170-215`)
- `packages/server/src/agent/agent-manager.ts` (`onSessionAttached`, `attachSession`), archive/delete events
- `packages/server/src/daemon/bootstrap.ts` (`onSessionAttached` composition `:376`), `daemon/dev-bootstrap.ts`

## What to build
- `AgentService.attach(agentId, session)` / `detach(agentId)`, composed into `onSessionAttached` in both
  bootstraps; detach when a session is replaced, closed (idle close included), archived or deleted.
- Per agent: one batcher, an ordered queue (`timelineFor` is async), the `expectedEchoes` list.
- `record`: drop the event when the agent is gone or archived; `user_message` → `consumeEcho` or record with a
  new `messageId`; batcher; flush and clear `expectedEchoes` at a turn end.
- `beginTurn` pushes the prompt to `expectedEchoes`; a successful steer or follow-up pushes its text.
- `executeTurn` no longer subscribes: it awaits `run()`, then the recorder's queue, then settles as today.
- `compact` no longer subscribes; it keeps appending the `failed` row when `compact()` throws after a
  `started` row with no terminal row (read from the timeline).

## Out of scope
Status and claim for a turn Pi starts (task-005). Rendering (task-006).

## Acceptance criteria
- [ ] Every existing turn, steer, compaction, fork and interrupt test passes unchanged in its assertions.
- [ ] `#ext custom`: one `custom_message` row inside the turn; after a daemon restart a fetch returns it
      (dev daemon with persistence off: compare the live rows only).
- [ ] `#ext inject`: exactly one row for the injected message; the client's prompt has exactly one row.
- [ ] Two steers during a turn: one row each. A `/x` prompt whose echo text differs: one row.
- [ ] `#ext idle`: the custom message while idle is recorded and sent; the status does not change.
- [ ] `#ext early`: the message is in the timeline.
- [ ] A manual compaction records exactly one `started` and one terminal row.

## Test / verification plan
- New daemon test file (e.g. `agent/session-recorder.test.ts`) through the dev daemon and `connectTestClient`.
- `npx vitest run packages/server`; `npm run build:server`; lint/format.

## Notes
The idle turn's rows are recorded here; its status and `busy` come in task-005. Until then such a run is
recorded with the agent `idle`, which is acceptable inside the sprint.
