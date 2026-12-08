# Task 001 — Protocol and daemon: `details` on `custom_message`

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/server (Pi adapter), docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A custom message's `details` reaches clients, trimmed like a tool result's `details`, live and after a reload (C2).

## Context / why
Pi's TUI renders an extension's message from its `details`; RPC mode drops it today (D4 of
`swe/notes/extension-compat-survey.md`). The workbench's Details section (task-005) needs it.

## Scope references
- `swe/features/custom-message-rows.md` § Wire, § Daemon, § Error handling & edge cases (the `details` rows), C2
- `packages/server/src/agent/providers/pi/tool-arguments.ts` (`trimJson`), `event-mapper.ts` (how the `tool` kind sets `details`/`detailsCut`)

## What to build
- `packages/protocol/src/messages.ts`: `details: z.unknown().optional()` and `detailsCut: z.array(argumentsCutSchema).optional()` on the `custom_message` stream event.
- `message-content.ts`: `customMessageEvent(customType, content, details?)`; set both fields from `trimJson(details)` when `details !== undefined` and `JSON.stringify(details) !== undefined`.
- `event-mapper.ts` (`message_end`, `role: "custom"`, `display: true`) passes `message.details`; `session-hydration.ts` passes `entry.details` for `custom_message` entries.
- No ANSI stripping of `details` (as for tool `details`); `details` never in a log line.
- `docs/agent-stream-events.md`: both fields under `custom_message`.

## Out of scope
Mock recipes and the fixture (task-002); every workbench change.

## Acceptance criteria
- [ ] Live event and hydrated row carry `details` (and `detailsCut` when trimmed); neither field without `details`, nor when `JSON.stringify` gives `undefined`.
- [ ] Over 64 KiB: trimmed, valid JSON, `detailsCut` lists the cuts.
- [ ] Protocol schema accepts both fields and still accepts an event without them.

## Test / verification plan
- `npx vitest run` on the protocol schema test, `packages/server/src/agent/providers/pi/extension-messages.test.ts` and `session-hydration.test.ts`; `npm run build:protocol`, `npm run build:server`; scoped fmt and lint.
