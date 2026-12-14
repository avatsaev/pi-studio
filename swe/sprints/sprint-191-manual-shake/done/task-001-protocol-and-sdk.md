# Task 001 — Protocol and SDK: `agent_shake_*`, shake fields on `compaction`, `contextShake`

- **Sprint:** sprints/sprint-191-manual-shake
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** protocol / client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire contract for manual shake, additive only, plus the SDK method.

## Scope references
- `swe/features/context-shake.md` § Protocol (append-only), § Timeline and UI (divider)
- `packages/protocol/src/messages.ts` (`compaction` stream event ~l.415, `agent_compact_*` pattern)
- `packages/protocol/src/client-capabilities.ts` (feature flags + `COMPAT` entries, e.g. `fileCopy`)
- `packages/protocol/fixtures/external-clients/` and `swe/architecture/external-client-fixtures.md`
- `packages/client/src/pistudio-client.ts` (compact method ~l.295), the daemon client request helpers

## What to build
- `agent_shake_request {agentId}` → `agent_shake_response {outcome: "shaken" | "nothing_to_shake",
  shakeId?, tokensBefore, estimatedTokensAfter?, regions?}`; refusals stay `rpc_error`
  (`not_found`, `busy`, `unsupported`, `not_shakeable`, `cap_exceeded`).
- `compaction` stream event: new optional `method: "shake" | "summary"` and `regions?: number`
  (`.passthrough()`, optional; old clients unaffected).
- Feature flag `contextShake` with a `COMPAT` entry (`addedIn` ≤ `packages/server/package.json` version).
- External-client fixtures for the new request/response and a shake `compaction` event (additive: no
  `formatVersion` bump); regenerate signatures with `npm run fixtures:update -w @av-pi-studio/protocol`.
- SDK: `shakeAgent(agentId)` on the client facade with a long RPC timeout like compact's.

## Out of scope
Daemon handling (task-004), UI (task-006).

## Acceptance criteria
- [ ] Schemas accept the new messages and a `compaction` event with and without `method`/`regions`.
- [ ] Layer A fixture test passes with the new fixtures.
- [ ] The SDK sends the request and resolves with the parsed response (client unit test with a fake
      transport).

## Test / verification plan
- `npx vitest run packages/protocol packages/client`
- `npm run build:protocol && npm run build:client`; lint/fmt on changed files.
