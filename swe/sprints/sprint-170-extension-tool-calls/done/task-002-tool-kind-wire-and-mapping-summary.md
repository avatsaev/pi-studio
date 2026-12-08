# Task 002 summary — tool-kind-wire-and-mapping

Server + CLI part done by ServerExtension; the workbench part is WorkbenchB's (done: its tool tables).

Built: `mapToolCall` (built-ins by exact case-sensitive name; everything else the generic `tool` kind with `trimArguments`/`pickImages`, `stripAnsi` on output); 20 tests in providers/pi/tool-mapping.test.ts; pi-adapter.test.ts fixed (`shell` → `bash`, `read_file` → `read`, `task` → generic); mock `#tool ext` (nested arguments, one generated PNG) and the scenario steps `#tool ext` / `#ext custom` + `variantKey` `agent_stream.tool_call.tool` in test-support/external-fixtures-scenario.ts, so Layer B of the external fixtures passes for the two new fixtures; CLI `formatStreamEvent`: `[tool <status>] <name>`, `fetch`/`task` handling removed. `rg '"fetch"|"task"'` over server providers and cli: only the negative cases in tool-mapping.test.ts.

Files: providers/pi/{event-mapper,tool-mapping.test}, providers/mock/tool-script(.test).ts, test-support/external-fixtures-scenario.ts, packages/cli/src/agent-commands(.test).ts.

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).


# Task 002 summary (complete)

Wire change and fixtures by the orchestrator (`tool` kind and `ArgumentsCut` in `messages.ts`, `fetch`/`task` removed, fixtures `formatVersion` 4 with `agent_stream.tool_call.tool.json`, dated CHANGELOG entry, regenerated signatures; the layer-A and layer-B fixture tests pass). Server mapper and CLI by ServerExtension (summary above), workbench tool tables by WorkbenchB. `rg '"fetch"|"task"'` over protocol, server providers, workbench timeline and CLI finds only negative test cases and the todo panel's own row kind. Acceptance: met.
