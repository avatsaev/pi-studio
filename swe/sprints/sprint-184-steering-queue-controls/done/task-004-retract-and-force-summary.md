# Task 004 — Daemon: retract and force (Send now) — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
`agent/steering-controls.ts` registers `steer_retract_request` and `steer_force_request` (answers `steer_retract_response`/`steer_force_response`), both through `manager.queues.of(agentId).run` so changes are serial per agent with one final `queue_update`. Clear-and-put-back keeps own entries' images and id and re-expects their echo; other strings go back as text. Retract answers `{ok, text, images?}` and appends `user_message_retracted`, or `not_queued`. Force checks `not_queued`, then `compacting`, then clears; interrupts a running turn and waits up to 30 s (`FORCE_CANCEL_TIMEOUT_MS`, else `cancel_timeout` with everything put back), then `handleSendPrompt` (new `messageId`); on `busy` retracts the old row and returns the text/images; on acceptance retracts the old row and puts the rest back. Without `messageId` the oldest owned entry is the target; extension strings are never targets. Wired in `bootstrap.ts` and `dev-bootstrap.ts`.

## Files created / changed
- New: `packages/server/src/agent/steering-controls.ts` (+ `steering-controls.test.ts`, 19 tests)
- Edited: `steering-queue.ts` (`placeEntries`, `QueueLists`, `QueueOwners`, `find`, `takeAll`; + tests), `agent-manager.ts` (`claimKind`), `agent-service.ts` and `session-recorder.ts` (`forgetEcho`), `daemon/bootstrap.ts`, `daemon/dev-bootstrap.ts`
- Docs: `packages/server/AGENTS.md`, `docs/agent-stream-events.md` (`queue_update` ids; added the missing `user_message_retracted` row)

## How it satisfies the scope
The RPC names are `steer_retract_request`/`steer_force_request` (the assignment message used an `agent_` prefix; protocol and SDK names have none). `steeringControls` already flows through `SERVER_FEATURES`, so no flag edit was needed.

## Build & test results
Task-level (run by the implementing agent):
```
$ npx vitest run packages/server/src/agent/steering-controls.test.ts -> 19 passed
$ npx vitest run packages/server/src/agent packages/server/src/daemon packages/server/src/ws -> 102 files, 1421 tests passed
$ npx tsc -p packages/server --noEmit; npm run build:server -> clean
$ scoped oxfmt / oxlint -> clean
```
Sprint-end gate (run by the orchestrator on the combined tree, after every code task):
```
$ npm run build            -> success
$ npm run typecheck        -> success (tsc -b)
$ npm run lint             -> 0 errors (pre-existing warnings only: daemon-client.ts no-underscore-dangle, Attachments.tsx prefer-add-event-listener)
$ npm run fmt:check        -> All matched files use the correct format (1484 files)
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed (fmt, web, clippy, layers, test, panic_hunt, doctest, wasm)
```

## Acceptance criteria
- [x] Retract the middle of three: text/images returned, other two back in order with ids, one `user_message_retracted`, one `queue_update`.
- [x] Retract of a delivered message: `not_queued`, queue unchanged (delivered earlier and during the clear).
- [x] Force during a turn: `turn_canceled`, old row retracted, new `user_message`, others re-queued after acceptance.
- [x] Force on idle agent with leftover queue: no interrupt, prompt accepted.
- [x] Force while another client's prompt wins: `busy` with text/images, row retracted, others put back.
- [x] Force while compacting: `compacting`, nothing changed, `clearQueue` not called.
- [x] Turn not settling in 30 s (fake timers): `cancel_timeout`, everything put back.
- [x] A steer during a force waits and lands after the put-back.
- [x] Force without `messageId`: oldest becomes prompt; oldest delivered → next; empty copy → `not_queued`; extension string put back as text.

## Follow-ups / TODO(verify)
- Handlers never ran against a live Pi; Pi's `queue_update` ordering stays unconfirmed (task 007).
- Put-back happens while the new turn starts; whether Pi's `steer` while idle queues cleanly in that window is unverified.
- If Pi's `queue_update` arrives after its answer, a put-back entry's `piText` reverts to the typed text (only if Pi violates the assumed order).
- `/new`/`/switch` edge case from task 003 still open.
- No external-client fixtures added (none exist for `steer_agent_request` either).
