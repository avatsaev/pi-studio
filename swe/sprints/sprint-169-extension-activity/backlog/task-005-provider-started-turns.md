# Task 005 — A turn Pi starts runs like a client's

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (agent service, session operations)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-004

## Goal
When Pi starts a run on its own, the agent is `running` with its claim held until the run ends, then
settles with exactly one `agent_update` (D1).

## Context / why
An extension's `sendUserMessage` from a timer, an event or a command handler starts a run no client asked
for (P5, P6). After task-004 its rows are recorded, but the agent stays `idle`, a client's send races Pi, and
the idle sweep could close the process mid-run.

## Scope references
- `swe/features/extension-activity-timeline.md` § A turn Pi starts on its own, § Error handling
- `packages/server/src/agent/agent-service.ts` (`TurnClaim`, `claimTurn`, `turnSettled`, `hasTurn`,
  `settleTurn`, `broadcastAll`)
- `packages/server/src/agent/agent-manager.ts` (`claim`, `isClaimed`, `setStatus`)
- `packages/server/src/agent/session-operations.ts` (`handleInterrupt` `:71-111`)
- `packages/server/src/agent/idle-session-reaper.ts` (skips a claimed agent; no change expected)

## What to build
- Recorder: on `turn_started` while no client turn is in `run()`: start an epoch, open a provider turn, take
  the claim at once, or after `turnSettled` when another claim is held (P6: the command's turn still
  settling; a compaction or session operation); `setStatus(running)` and broadcast `agent_update running`.
- On the turn's terminal event: status `error` when the event or the last row is `turn_failed`/`error`, else
  `idle`; `setStatus`, broadcast, release. Detaching settles an open provider turn as for an exit.
- `hasTurn` is true while a provider turn is open (so `interrupt_agent` sends Pi's abort and does not force
  the status).
- `lastUserMessageAt` not stamped; no title generation.

## Out of scope
Workbench and CLI (task-006).

## Acceptance criteria
- [ ] `#ext idle`: clients get `agent_update running`, the turn's rows (`turn_started` first), then exactly one
      `agent_update idle`; `send_agent_prompt` during it is refused `busy`.
- [ ] A provider turn that starts while a client turn's claim is still held is claimed after its release, and
      its rows are recorded from the start.
- [ ] `interrupt_agent` during a provider turn ends it `turn_canceled` then `idle`.
- [ ] Killing the provider's process during a provider turn ends it `turn_failed` then `error`.
- [ ] Archiving during a provider turn releases the claim and sends no `agent_update`.

## Test / verification plan
- Daemon tests through the dev daemon (`#ext idle`, with shortened delays); a unit test of the P6 chaining
  with a stub session.
- `npx vitest run packages/server`; `npm run build:server`; lint/format.

## Notes
The mock cannot reproduce P6's exact order (`handled` ack, then `agent_start`); the stub-session unit test
covers it, and task-007's live check covers it against Pi.
