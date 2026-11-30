# Task 001 — Protocol and SDK — Summary

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
`syncInProgress` (optional) on the pack list and set responses; report `removed`, `kept[{identity,source,pack}]` and failure `action`; the `extension_packs_changed` message as a `sessionMessageSchema` member; `PiStudioClient.onExtensionPacksChanged`; the scripted daemon answers the new fields.

## Files created / changed
| File | Change |
|---|---|
| `packages/protocol/src/messages.ts` | new fields, new schema, union member |
| `packages/protocol/src/session-messages.test.ts` | new test |
| `packages/protocol/AGENTS.md` | schema row |
| `packages/client/src/pistudio-client.ts` | `onExtensionPacksChanged` |
| `packages/client/src/pistudio-client.test.ts` | listener + unsubscribe test |
| `packages/client/src/test-support/scripted-daemon.ts` | new fields in scripted answers |

## Build & test results
`npm run build:protocol && npm run build:client` passed; `npx vitest run packages/protocol/src/session-messages.test.ts packages/client/src/pistudio-client.test.ts`: 2 files, 207 tests passed.

## Acceptance criteria
- [x] New fields and message parse; old payloads still parse (protocol test)
- [x] `onExtensionPacksChanged` delivers and its unsubscribe stops delivery (client test)

## Follow-ups / TODO(verify)
None.

## Wave gate
Wave 1 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0 (warnings only, none in changed files); `npm test` 352 files / 5134 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the two shell tests and one app test that assumed no settings.json after open were updated. `npm run fmt:check` reports 25 pre-existing files; none is a changed file.
