# Task 004 — `parentCallId` on live and hydrated tool calls

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (Pi event mapper, hydration)
- **Priority:** P2
- **Estimated size:** M
- **Depends on:** sprint-201/task-002, sprint-201/task-004

## Goal
Tool calls a `codemode` script makes carry the calling card's `callId` as `parentCallId`, live and after reopening an
agent (D17, P6).

## Scope references
- `swe/features/mcp-servers.md` § Timeline (Live, Hydration), § Ground truth (Nested calls), P6
- `packages/server/docs/mcp-servers-live-results.md` T6 (whether live events carry `parentToolCallId`)
- `packages/server/src/agent/providers/pi/event-mapper.ts` (tests in `providers/pi/pi-adapter.test.ts` / `tool-mapping.test.ts`; add a focused `event-mapper.test.ts` if clearer)
- `packages/server/src/agent/providers/pi/session-hydration.ts` (+ tests)
- `node_modules/@earendil-works/pi-ai/dist/types.d.ts:434-452` (`nestedCalls`)
- `docs/agent-stream-events.md` (updated in s205/t001)

## What to build
- Live: `tool_execution_start|update|end` with `parentToolCallId` → `tool_call.parentCallId` (ephemeral `partial`
  updates too). If T6 found no `parentToolCallId`, derive it from the nested id shape `<calling id>/<n>` recorded there.
- Hydration: after the `tool_call` row of a `toolResult` message that has `nestedCalls`, one row per recorded call:
  `callId = id`, `parentCallId = message.toolCallId`, tool from `mapToolCall({name, arguments})` (omitted arguments →
  `argumentsCut [{path:"", omittedBytes: argumentsBytes}]`), status `ok` → `completed`, `error`/`unfinished` → `error`
  with the error text or "did not finish" as output, timestamp of the parent entry. `complete:false` → recorded calls
  only.

## Acceptance criteria
- [ ] Mapper test: nested start/update/end carry `parentCallId`; a model-issued call has none.
- [ ] Hydration test on a fixture session file with a codemode result holding two nested calls (one ok, one error, one
      with omitted arguments): rows in order, statuses and `argumentsCut` as above, no output on the ok row.

## Test / verification plan
- `npx tsc -b packages/server`, `npx vitest run packages/server/src/agent/providers/pi/pi-adapter.test.ts packages/server/src/agent/providers/pi/session-hydration.test.ts` (plus any new mapper test file).
