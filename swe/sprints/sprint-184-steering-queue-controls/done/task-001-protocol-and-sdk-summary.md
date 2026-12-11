# Task 001 — Protocol and SDK: steering controls on the wire — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
`queue_update` gains optional `steeringIds`/`followUpIds`; new stream event `user_message_retracted`; passthrough schemas for the retract and force requests/responses (retract requires `messageId`, force's is optional; closed `reason` enums: retract `not_queued`; force `not_queued`, `compacting`, `cancel_timeout`, `busy`). `SERVER_FEATURES.steeringControls` with COMPAT entry. SDK agent handle gains `retractSteer(messageId)` and `forceSteer(messageId?)` (force uses `PI_COMMAND_TIMEOUT_MS`).

## Files created / changed
- `packages/protocol/src/messages.ts`
- `packages/protocol/src/client-capabilities.ts` (+ test: feature-key list)
- `packages/protocol/src/steering-controls.test.ts` (new)
- `packages/client/src/pistudio-client.ts` (+ test)

## How it satisfies the scope
Matches the sprint spec's shapes. Deviation: the agent guessed COMPAT `addedIn` 0.3.23; the orchestrator changed `steeringControls` `addedIn` to 0.3.28, the next npm release after the published 0.3.27.

## Build & test results
Task-level (run by the implementing agent):
```
$ npx oxfmt / npx oxlint (6 changed files) -> clean
$ npm run build:protocol -> passed
$ npm run build:client -> passed
$ npx vitest run packages/protocol packages/client -> 31 files, 761 tests passed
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
- [x] Each schema accepts the spec shapes and rejects an unknown `reason`; retract rejects missing `messageId`; force works with and without.
- [x] `queue_update` without ids still validates.
- [x] `retractSteer`/`forceSteer` send the right type with `agentId`/`messageId` and resolve with the answer; `forceSteer()` sends no `messageId`.

## Follow-ups / TODO(verify)
- Response schemas are flat optional-field objects, not discriminated unions on `ok`; consumers narrow on `ok` and `reason`.
- Protocol/client AGENTS.md were updated in task 006.
