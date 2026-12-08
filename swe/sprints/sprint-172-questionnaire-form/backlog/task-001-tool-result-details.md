# Task 001 — Protocol and daemon: the tool result's `details` on the `tool` kind

- **Sprint:** sprints/sprint-172-questionnaire-form
- **Status:** backlog
- **Type:** feature
- **Area:** packages/protocol, packages/server (Pi adapter, mock), fixtures
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
A finished `tool`-kind call carries its result's structured `details` (trimmed like the arguments), live and
after a reload, so a client can read a tool's answer without parsing its text (Q1).

## Context / why
rpiv-ask-user-question returns its answers as `details: {answers, cancelled}`; Pi has it on
`tool_execution_end` and in the session file's `toolResult`, but `mapToolCall` drops it for the `tool` kind
(sprint 170 had no consumer). The answered group (task-006) needs it after a reload and in other windows.

## Scope references
- `swe/features/questionnaire-form.md` § Wire, § Daemon, Q1, Q6
- `swe/features/extension-tool-calls.md` § `ToolCallDetail` caps (the trimming rule reused here)
- `packages/protocol/src/messages.ts` (`toolCallDetailSchema` `tool` variant, `argumentsCutSchema`)
- `packages/server/src/agent/providers/pi/event-mapper.ts` (`mapToolCall`, `resultDetails`)
- `packages/server/src/agent/providers/pi/tool-arguments.ts` (`trimArguments`)
- `packages/server/src/agent/providers/pi/session-hydration.ts` (already passes `details`)
- `packages/server/src/agent/providers/mock/tool-script.ts` (`#tool ext`)
- `packages/protocol/fixtures/external-clients/` (+ `README.md`, `manifest.json`), `docs/agent-stream-events.md`

## What to build
- Protocol: `tool` variant gains `details: z.unknown().optional()` and `detailsCut: z.array(argumentsCutSchema).optional()`.
- Rename `trimArguments` to a value-neutral name (e.g. `trimJson`), move every caller, no alias; apply it to
  `result.details` in `mapToolCall`'s `tool` branch, setting `details`/`detailsCut` only when the result has
  JSON-serialisable `details`. Start and partial events never carry it.
- Mock `#tool ext`: its end event carries a small `details` object, so the fixture can be recorded.
- Fixture `agent_stream.tool_call.tool.details.json` (completed call with `details`), additive, `since` the
  current floor; regenerate signatures (`npm run fixtures:update -w @av-pi-studio/protocol`).
- Docs: `docs/agent-stream-events.md` (the two fields), `packages/protocol/AGENTS.md`, `packages/server/AGENTS.md`
  where the `tool` kind is described; `swe/features/extension-tool-calls.md`'s "result `details` (opaque, no
  consumer)" line points to this feature.

## Out of scope
Any workbench use of `details` (task-004, task-006). The `edit` kind's details reading stays as is.

## Acceptance criteria
- [ ] A completed extension tool with `details` maps to `{kind:"tool", …, details}`; with an over-cap string
      the value is cut and `detailsCut` names the path; a start event has no `details`.
- [ ] A hydrated `toolResult` with `details` yields the same `details` as the live event.
- [ ] External fixtures Layer A and Layer B pass with the new file.

## Test / verification plan
- `npx vitest run packages/server/src/agent/providers/pi/tool-mapping.test.ts packages/server/src/agent/providers/pi/session-hydration.test.ts packages/server/src/agent/providers/pi/tool-arguments.test.ts packages/protocol packages/server/src/daemon/external-fixtures-e2e.test.ts`
- `npm run build:protocol && npm run build:server`; scoped `npx oxfmt` and `npm run lint`.

## Notes
`details` of other extensions can be large; the 64 KiB total cap bounds each call (the daemon's timeline
evicts idle agents, daemon-performance § C).
