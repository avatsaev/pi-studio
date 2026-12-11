# Task 001 — Protocol and client SDK: queue ids, retraction event, retract and force requests

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire contract of the spec exists, validated, with SDK methods, so the daemon and the workbench can be built
against it in parallel.

## Context / why
S6, S7, S8. Everything is append-only: new optional fields on `queue_update`, one new stream event kind, two new
request/answer pairs and one feature flag.

## Scope references
- `swe/features/steering-queue-controls.md` § Public contract (Wire, Client SDK), S6–S8, S16
- `packages/protocol/src/messages.ts` (`agentStreamEventSchema` `queue_update` ~383, `user_message` ~323; steering
  schemas ~963–1011; the message registry ~2666)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES`)
- `packages/client/src/pistudio-client.ts` (agent handle interface ~258, `steer`/`followUp` ~1430;
  `PI_COMMAND_TIMEOUT_MS` ~165)

## What to build
- `queue_update`: optional `steeringIds` and `followUpIds`, `z.array(z.string().nullable())`.
- Stream event `{kind: "user_message_retracted", messageId: string}` in the union.
- `steer_retract_request` / `_response` and `steer_force_request` / `_response` as in the spec, `.passthrough()`,
  registered where the other steering schemas are; the `reason` fields are closed enums. `messageId` is required on
  the retract request and optional on the force request (absent = the oldest queued message, S16).
- `SERVER_FEATURES.steeringControls` with a doc comment naming the two requests and the event.
- SDK: `retractSteer(messageId)` and `forceSteer(messageId?)` on the agent handle, typed answers; `forceSteer` with
  `PI_COMMAND_TIMEOUT_MS`.

## Acceptance criteria
- [ ] Each new schema accepts the spec's shapes and rejects an unknown `reason`; the retract request rejects a
      missing `messageId`, the force request accepts one.
- [ ] A `queue_update` without ids still validates.
- [ ] `retractSteer` / `forceSteer` send the right type with `agentId` and `messageId` and resolve with the answer;
      `forceSteer()` sends no `messageId`.

## Test / verification plan
- `npx vitest run packages/protocol packages/client`
- `npm run typecheck` (or `tsc -b --force` after the signature additions); `npm run lint`; scoped `npx oxfmt`.

## Notes
- No external-client fixtures: the desktop's Rust side does not steer. Docs are task 006.
