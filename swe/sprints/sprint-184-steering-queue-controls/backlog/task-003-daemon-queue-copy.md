# Task 003 — Daemon: the agent queue copy, queue ids, echo carry-over, handled steers

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server/src/agent
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
The daemon knows which queued strings are its own messages, tells every client by id, keeps their echo
expectations across a turn end, and no longer leaves a row for a steer Pi handled.

## Context / why
S4, S5, S6, S12, S15 and review findings 1–3. Task 004's retract and force sequences are built on this copy.

## Scope references
- `swe/features/steering-queue-controls.md` § Behavior (The daemon's queue copy), S4–S6, S12, S15, § Review findings
- `packages/server/src/agent/session-operations.ts` (`handleSteer` ~122)
- `packages/server/src/agent/session-recorder.ts` (`expectEcho` ~186, `record` ~252: echo matching and the reset at
  a turn end ~296–300; `consumeEcho` ~84)
- `packages/server/src/agent/agent-stream-rpc.ts` (subscribe answer), `agent-stream-subscriptions.ts`
- `packages/server/src/agent/idle-session-reaper.ts`
- `packages/server/src/agent/agent-service.ts` (`appendStreamEvent`, the single rule site for ephemeral events)

## What to build
- **Test first (finding 3):** in `session-recorder.test.ts`, a steer recorded by the daemon, a `turn_canceled`, then
  Pi's echo of that steer in the next turn. Today it records a second row; after this task it records none.
- A per-agent queue copy (new module, e.g. `agent/steering-queue.ts`, pure enough to unit test): entries
  `{messageId, kind, text, images, piText}`; `reconcile(steering, followUp)` drops delivered entries (in-order
  subsequence match on `piText`) and returns the id arrays; a per-agent serial runner every queue change goes through
  (S9's "one at a time"; task 004 adds the hold).
- `handleSteer`: through the runner; after Pi answers, `piText` = the last entry of the matching list in the latest
  `queue_update` seen (typed text if none); `handled` → append `user_message_retracted` for the row, no entry.
- Provider `queue_update` → reconcile → forward with `steeringIds` / `followUpIds`.
- Subscribe: when the agent's last known queue is not empty, send that connection one `queue_update` after the answer.
- Session detach (whatever the cause): drop the copy; if it held entries, one `queue_update` with empty lists and ids.
- Recorder: at a turn end, re-arm the echo expectations (text and `messageId`) of entries still in the copy instead
  of forgetting them.
- Reaper: an agent whose copy is not empty is not closed.

## Acceptance criteria
- [ ] Finding 3's test passes (one row).
- [ ] Two identical steers get two ids; delivering the first leaves the second's id in the next `queue_update`.
- [ ] An extension's string in Pi's list gets `null`.
- [ ] A `#handled` steer (mock) leaves no row: the stream has `user_message` then `user_message_retracted`.
- [ ] A late subscriber gets the queue with ids; a detach clears it.
- [ ] The reaper keeps an idle agent with a queued message.

## Test / verification plan
- `npx vitest run packages/server/src/agent` (session-ops, session-recorder, idle-session-reaper, agent-stream-rpc,
  the new module's test).
- `npm run typecheck`; `npm run lint`; scoped `npx oxfmt`.

## Notes
- `queue_update` stays ephemeral (`appendStreamEvent`); `user_message_retracted` is stored.
- The `piText` source is S5's ordering assumption (spec § TODO(verify)); the fallback keeps the feature working
  when nothing was expanded.
