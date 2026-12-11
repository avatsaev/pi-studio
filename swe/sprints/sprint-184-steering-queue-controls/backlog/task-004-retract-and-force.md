# Task 004 — Daemon: `steer_retract_request` and `steer_force_request`

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server/src/agent, packages/server/src/daemon
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003

## Goal
Edit and Send now work on the daemon, with every outcome of the spec, without a client ever seeing the queue empty
for a moment.

## Context / why
S1–S3, S8–S11, S14. Both sequences clear Pi's whole queue and put the rest back; Force also cancels the turn and
sends through the normal prompt path.

## Scope references
- `swe/features/steering-queue-controls.md` § Behavior (Edit, Send now), § Public contract (Wire), § Edge cases, S16
- `packages/server/src/agent/session-operations.ts` (`handleInterrupt` ~72, handler registration ~40)
- `packages/server/src/agent/agent-service.ts` (`handleSendPrompt` ~634, `acceptPrompt`, `claimTurn`, `hasTurn`,
  `turnSettled`)
- `packages/server/src/agent/agent-manager.ts` (`claim`, `whenUnclaimed`, `isClaimed`, `BUSY_REASON`)
- `packages/server/src/daemon/bootstrap.ts` and the dev bootstrap (handler registration; `serverFeatures` comes from
  `SERVER_FEATURES`)

## What to build
- The hold (S9): while a retract or force runs, provider `queue_update`s are kept back; at the end one
  `queue_update` with the final lists and ids goes out.
- Put-back helper: given `clear_queue`'s lists, re-queue every string but the target into its own kind, in order;
  own entries from the copy (images, same `messageId`, echo re-armed, no row); others as text. A rejected put-back of
  an own entry retracts its row; every rejection is logged.
- `steer_retract_request`: § Behavior Edit steps 1–5; answer `{ok:true, text, images}` with the typed text.
- `steer_force_request`: § Behavior Send now steps 1–5. The target is resolved after the clear: the given
  `messageId`, or without one the copy's oldest entry still in the returned lists (S16; an extension's string is
  never the target). Cancel = the existing interrupt path, then
  `whenUnclaimed` raced against 30 s. Accept with the same code as `send_agent_prompt` (a new `messageId`; the old
  row retracted before the turn's rows). `busy` from the claim → answer with the message's text and images.
  `compacting`: the agent's claim kind is a compaction.
- Unknown or archived agent → `rpc_error`, like a send.
- Register both handlers in both bootstraps; `steeringControls` is advertised through `SERVER_FEATURES`.

## Acceptance criteria
- [ ] Retract the middle of three (mock): answer carries its text and images; the other two are re-queued in order
      with their ids; the stream has one `user_message_retracted` and no intermediate empty `queue_update`.
- [ ] Retract of a message Pi already delivered: `not_queued`, queue unchanged.
- [ ] Force during a turn: `turn_canceled`, the old row retracted, a new `user_message` + turn for the forced text,
      the others re-queued after acceptance; answer `ok` at acceptance.
- [ ] Force on an idle agent with a leftover queue: no interrupt, prompt accepted.
- [ ] Force while another client's prompt takes the agent first: `busy` with text and images, its row retracted.
- [ ] Force while compacting: `compacting`, nothing changed. A turn that does not settle in 30 s (fake timers):
      `cancel_timeout`, everything put back with the forced message first.
- [ ] A steer sent during a force waits and lands after the put-back.
- [ ] Force without `messageId`, three queued (mock): the oldest becomes the prompt, the other two are re-queued in
      order. With the oldest already delivered, the next one is the prompt. With an empty copy: `not_queued`. An
      extension's string ahead of the copy's entries is put back, not sent.

## Test / verification plan
- `session-ops.test.ts` (or a new `steering-controls.test.ts`) against the mock provider; fake timers for S10.
- `npx vitest run packages/server/src/agent packages/server/src/daemon`; `npm run typecheck`; `npm run lint`;
  scoped `npx oxfmt`.
