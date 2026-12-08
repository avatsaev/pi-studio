# Task 002 summary — sdk-selectors-and-mock-recipes

Mock-provider half done by ServerExtension (the SDK half — `createdAt` on the notify effect, `statusSurfaces`/`widgetSurfaces` — is Main's).

Built: providers/mock/ui-script.ts recipes `#ui status [text]`, `status:clear`, `widget`, `widget:below`, `widget:long` (40 lines), `widget:clear`, `notify:long` (20 lines); `UiScriptStep` gained `surfaceKey`/`removed`, passed by the mock's `raiseScriptedDialog` into the `ProviderUiRequest`; keys `status:mock`, `widget:mock-widget`, `widget:mock-widget-below`; payload field names are Pi's (`statusKey/statusText`, `widgetKey/widgetLines/widgetPlacement`; a clear sends the key alone). Tests: ui-script.test.ts (8 new + help), mock-provider.test.ts.

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).


# Task 002 summary (complete)

SDK half by the orchestrator: the `notify` effect carries `createdAt`; `statusSurfaces(state, agentId)` and `widgetSurfaces(state, agentId, placement)` in `packages/client/src/agent-ui-state.ts` (sorted by key; `aboveEditor` for a missing or unknown placement; removed/cleared entries omitted), tests in `agent-ui-state.test.ts` (4 new) and the controller test updated, `packages/client/AGENTS.md`. `npx vitest run packages/client` 338 passed; `npm run build:client` ok. Mock half by ServerExtension (above). Acceptance: met.
