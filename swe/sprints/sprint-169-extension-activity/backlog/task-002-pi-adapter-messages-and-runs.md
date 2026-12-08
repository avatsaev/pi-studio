# Task 002 — Pi adapter: user and custom messages, any run, held early events

- **Sprint:** sprints/sprint-169-extension-activity
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (Pi provider)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
The Pi adapter turns Pi's user and custom messages into stream events, live and from the session file,
reports a turn for every run whoever started it, and holds events emitted before its first subscriber.

## Context / why
The mapper ignores `message_start`/`message_end`, so injected user messages and custom messages are lost
(P1, P3); hydration drops `custom_message` entries. `handleProcessExit` only fails a turn started through
`run()`, so a run Pi started would leave a claim hanging once the daemon records such runs (task-005).
Pi runs `session_start` handlers before the daemon subscribes (P8, P9).

## Scope references
- `swe/features/extension-activity-timeline.md` § Provider contract, § Pi adapter, § Hydration
- `packages/server/src/agent/providers/pi/event-mapper.ts` (`createPiEventMapper`, ignored cases at `:322-328`)
- `packages/server/src/agent/providers/pi/session-hydration.ts` (`mapMessage`, `mapEntry`, `textOf`, `imagesOf`)
- `packages/server/src/agent/providers/pi/agent.ts` (`PiAgentSession`: `subscribe`, `fanOut`, `turnRunning`,
  `handleProcessExit`)
- `packages/server/src/agent/provider-contract.ts` (document the two rules on `subscribe`)

## What to build
- Mapper: `message_end` with `role: "user"` → `user_message {text, images}` (no `messageId`); with
  `role: "custom"` and `display: true` → `custom_message {customType, text: stripAnsi(text), images}`;
  `display: false` → nothing; `message_start` still ignored.
- Hydration: `custom_message` entries with `display: true` → the same event; `false` → nothing.
- `PiAgentSession`: `runActive` set on `agent_start`, cleared on `agent_settled`; `handleProcessExit` emits
  `turn_failed` when `runActive` or a `run()` is pending.
- Held events: `subscribe` delivers events emitted before the first subscriber to it first, in order; at most
  256 held, oldest dropped with one `warn`.
- Contract comments on `AgentSession.subscribe` for both rules.

## Out of scope
Recording these events (task-004); deduplicating the client's own echo (task-004).

## Acceptance criteria
- [ ] Mapper unit tests for user, custom (`display` both ways, ANSI, image blocks, string content).
- [ ] Hydration tests for `custom_message` entries in the active branch.
- [ ] A process exit during a run started without `run()` emits `turn_failed` with the reason.
- [ ] Events before the first subscriber reach it first and in order; the 257th drops the oldest.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi`; `npm run build:server`; lint/format.

## Notes
With the mapper now emitting Pi's echo of the client's prompt, `executeTurn`'s existing filter (drop a
`user_message` with no `messageId`) keeps live behaviour unchanged until task-004 replaces it. Check that the
existing turn tests stay green with that filter in place.
