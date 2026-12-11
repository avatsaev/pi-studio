# Task 003 — Daemon: the agent queue copy — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
The agent keeps its own steering-queue copy and labels each queued message by id for every client. `SteeringQueue` (entries `{messageId, kind, text, images, piText}`; `reconcile`, `observe`, `expandedSince`, `add`, `shown`, `end`, per-agent serial `run`) and `SteeringQueues` on `AgentManager.queues`. Matching is by `piText` in order from the back; unowned strings get `null`. `handleSteer` runs through the runner, holding Pi's `queue_update` until one update with `steeringIds`/`followUpIds` follows; a `handled` steer appends a stored `user_message_retracted`. `SessionRecorder` gives each session a copy, sends ids, re-arms echo expectations at turn end, and clears on detach. Subscribe sends a late joiner one ephemeral `queue_update` (`sendEphemeralStreamEvent`). The reaper keeps an agent whose copy holds a message.

## Files created / changed
- New: `packages/server/src/agent/steering-queue.ts` (+ `steering-queue.test.ts`)
- Edited: `agent-manager.ts`, `session-recorder.ts`, `session-operations.ts`, `agent-service.ts`, `agent-stream-rpc.ts`, `idle-session-reaper.ts`
- Tests: `session-recorder.test.ts`, `session-ops.test.ts`, `idle-session-reaper.test.ts`, `agent-stream-rpc.test.ts`, `ephemeral-stream.test.ts`
- Docs: `packages/server/AGENTS.md`, `packages/server/README.md` (reaper rows)

## How it satisfies the scope
Implements the spec's queue copy and fixes finding 3 (duplicate row for an echoed steer), test-first: the echo-matching test failed before the fix with the duplicate row, then passed.

## Build & test results
Task-level (run by the implementing agent):
```
$ npx vitest run packages/server/src/agent/session-recorder.test.ts -t "echo matching" -> failed before the fix (duplicate row), passed after
$ npx vitest run packages/server/src/agent -> 69 files, 1003 tests passed
$ npx vitest run packages/server/src/daemon packages/server/src/ws -> 32 files, 397 tests passed
$ npx tsc -p packages/server --noEmit -> exit 0
$ npm run build:server -> pass
$ npx oxfmt --check / npx oxlint (13 changed files) -> clean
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
- [x] Finding 3: one row for a steer echoed (replaces the test pinning the opposite; a second test keeps the old intent).
- [x] Two identical steers get two ids; delivering the first leaves the second's id.
- [x] An extension's string in Pi's list gets `null`.
- [x] A `#handled` steer leaves no row (`user_message` then stored `user_message_retracted`).
- [x] A late subscriber gets the queue with ids; detach clears it.
- [x] The reaper keeps an idle agent with a queued message and closes it once delivered.

## Follow-ups / TODO(verify)
- The runner holds Pi's `queue_update` during every change, including a plain steer (avoids a not-queued flicker); task 004 reuses `queue.run`.
- [INFERENCE] TODO(verify): if Pi does not emit `queue_update` when `/new`/`/switch` clears its queue, a stale entry could block the reaper until the next update.
- Spec TODO(verify) items (Pi event order, finding 3 against real Pi) still apply; checked in task 007.
- Test files were type-checked with a temp config; two errors remain on untouched lines (`ephemeral-stream.test.ts:104`, `agent-stream-rpc.test.ts:382`).
