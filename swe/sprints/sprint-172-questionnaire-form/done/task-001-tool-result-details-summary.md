# Task 001 — Tool result details — Summary

- Sprint: sprints/sprint-172-questionnaire-form
- Completed: 2026-12-08
- Status: done

## What was implemented
- Protocol: `tool` variant of `toolCallDetailSchema` gains `details` (unknown) and `detailsCut` (`ArgumentsCut[]`).
- Server: `trimArguments` renamed `trimJson` (no alias, all callers moved); `mapToolCall`'s `tool` branch sets `details`/`detailsCut` from `result.details` only when JSON-serialisable, on result rows only (start/partial never carry it). Hydration already passed `details`, so reload yields the same value.
- Mock `#tool ext` end event carries `details: {city, forecast}`.
- Fixture `agent_stream.tool_call.tool.details.json` (since 0.0.143, manifest, CHANGELOG additive entry, signatures regenerated). The Layer B scenario's `variantKey` maps a `tool` event with `details` to `.tool.details` (needed for the fixture to have a live producer).
- Docs: `docs/agent-stream-events.md`, protocol and server AGENTS.md, `extension-tool-calls.md` line now points to questionnaire-form.

## Files created / changed
| File | Change |
|---|---|
| packages/protocol/src/messages.ts | `details`, `detailsCut` |
| packages/server/src/agent/providers/pi/{event-mapper,tool-arguments}.ts | `trimJson`, details mapping |
| packages/server/src/agent/providers/mock/tool-script.ts | ext end `details` |
| packages/server/src/test-support/external-fixtures-scenario.ts | `.tool.details` variant key |
| packages/protocol/fixtures/external-clients/{agent_stream.tool_call.tool.details.json,manifest.json,CHANGELOG.md,.signatures.json} | new fixture |
| tests: tool-arguments, tool-mapping, session-hydration, mock tool-script | renamed / new / updated assertions |
| docs/agent-stream-events.md, packages/{protocol,server}/AGENTS.md, swe/features/extension-tool-calls.md | docs |

## How it satisfies the scope
See above; the `edit` kind and workbench are untouched.

## Build & test results
- `npm run build:protocol && npm run build:server`: ok.
- `npx vitest run packages/server/src packages/protocol`: 168 files, 2556 tests passed (includes external-fixtures-e2e Layer A/B).
- `npx oxfmt` on changed files; `npx oxlint packages/server/src packages/protocol/src`: no output (clean).
- `npm run fixtures:update -w @av-pi-studio/protocol`: wrote .signatures.json.

## Acceptance criteria
- [x] Completed ext tool maps with `details`; over-cap string cut with `detailsCut`; start has none — tool-mapping.test.ts.
- [x] Hydrated `toolResult` details equal live — session-hydration.test.ts.
- [x] Fixtures Layer A and B pass — external-fixtures-e2e.test.ts.

## Follow-ups / TODO(verify)
- Orchestrator: `features/questionnaire-form.md` status lines untouched. Docs for `swe/architecture/external-client-fixtures.md` not checked.
