# Task 004 — `parentCallId` on live and hydrated tool calls — Summary

- **Sprint:** sprints/sprint-203-mcp-servers-agents
- **Completed:** 2026-12-25
- **Status:** done

## What was implemented
The Pi event mapper copies Pi's `parentToolCallId` onto `tool_call.parentCallId` on nested calls'
`tool_execution_start|update|end` (ephemeral `partial` updates included); model-issued calls carry none.
Hydration (`session-hydration.ts`) rebuilds one nested row per recorded call after the parent
`toolResult` message's own row: `callId = id`, `parentCallId = message.toolCallId`, tool from
`mapToolCall({name, arguments})`, `ok` → `completed`, `error`/`unfinished` → `error` with the recorded
error text (or "did not finish") as `output`, omitted arguments marked as
`argumentsCut [{path:"", omittedBytes: argumentsBytes}]`, and the parent entry's timestamp; a
`complete:false` record simply yields the calls Pi kept. No results are ever shown (P6).

The T6 facts the mapper relies on were established live against the bundled Pi 1.11.0 without a model
credential — the model is a scripted OpenAI-compatible endpoint registered via `models.json` in a
throwaway `PI_CODING_AGENT_DIR` — and recorded in
`packages/server/docs/mcp-servers-live-results.md` § T6: nested events carry `parentToolCallId`,
model-issued events carry none, nested ids are `<calling id>/<n>`, the session file's `nestedCalls`
keeps name/arguments/status/error but no results (oversized arguments → `argumentsBytes`,
`complete:false`), a pending namespace shows the waiting call only as `id: "<parent>/?", status:
"running"` inside the calling tool's partial `details.calls`, and a direct call of a codemode-only MCP
tool fails with the 1.11.0 "not available as a direct tool call" error text.

## Files created / changed
- packages/server/src/agent/providers/pi/event-mapper.ts (`parentCallIdOf`, start/update/end)
- packages/server/src/agent/providers/pi/event-mapper.test.ts (new, focused nested-call mapper tests)
- packages/server/src/agent/providers/pi/session-hydration.ts (nested rows in `mapMessage` `toolResult`)
- packages/server/src/agent/providers/pi/session-hydration.test.ts (four nested-call tests on a fixture session file)
- packages/server/docs/mcp-servers-live-results.md (T6 section: setup, findings, verdict)

## Build & test results
`npx tsc -b packages/server` and `npm run build:server` pass; `npm run lint` 0 errors (43 pre-existing
warnings, unchanged from the clean tree); `npx oxfmt` on the four changed TS files; `npx vitest run
packages/server/src/agent/providers/pi/` 27 files / 415 tests pass; full `npx vitest run packages/server`
2920/2921 — the one failure (`daemon/bootstrap.test.ts` title-broadcast timing test) fails identically on
the untouched tree (pre-existing, not related).

## Acceptance criteria
- [x] Mapper test: nested start/update/end carry `parentCallId`; a model-issued call has none
      (`event-mapper.test.ts`).
- [x] Hydration test on a fixture session file with a codemode result holding nested calls (one ok, one
      error, one with omitted arguments): rows in order, statuses and `argumentsCut` as above, no output
      on the ok row (`session-hydration.test.ts`, plus `unfinished` → "did not finish" and the no-nested-calls regression).

## Not checked here
- The browser/workbench rendering of nested rows (sprint-204's scope; nothing client-side changed here).
- No real-model check was possible (no model key in the container); the T6 probe uses a scripted model —
  recorded as such in the results doc.

## Follow-ups / TODO(verify)
- `swe/features/mcp-servers.md` § TODO(verify) T6 should be ticked with the § T6 verdict above (left to the
  orchestrator; the spec was not edited here).
- sprint-205/task-001 updates `docs/agent-stream-events.md` (`parentCallId`, hydration without output) and
  the AGENTS.md per-file lines for `event-mapper.ts` / `session-hydration.ts`.
