# Task 001 summary — pi-adapter-ui-hygiene

Built in `PiAgentSession`: `forwardUiRequest` (every string of the payload, not `type`/`id`/`method`, through `stripAnsi` at any depth before `translateUiRequest`); styled `select` options remembered per request id (first wins on collision) and mapped back in `respondToUi` (`cancelled` untouched, `id` stamped last, entry dropped on answer and on close); UI requests before the first `onUiRequest` subscriber held (`HeldEvents`, 256, one warn) and delivered first, in order; contract comment on `onUiRequest`. Test: providers/pi/extension-ui-hygiene.test.ts (9, incl. a held `setStatus` reaching `AgentUiService.listSurfaces`).

Commands (scoped): `npm run build:server` ok; `npm run build:cli` ok; `npx vitest run packages/server/src/agent packages/server/src/daemon packages/protocol packages/cli` — 136 files, 2254 tests pass (run twice); `npx oxlint` and `npx oxfmt` on the changed files clean.

Acceptance criteria: met for the part named above.

TODO(verify): live check by the orchestrator (dev daemon / real Pi probe).
