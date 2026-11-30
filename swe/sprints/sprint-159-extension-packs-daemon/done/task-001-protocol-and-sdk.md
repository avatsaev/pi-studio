# Task 001 — Protocol and SDK: pack list fields, report fields, `extension_packs_changed`

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/protocol, packages/client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
The wire carries what the Extensions panel and the onboarding need: `syncInProgress`, the report's
`removed`/`kept`/failure `action`, and a new `extension_packs_changed` broadcast with an SDK listener.

## Context / why
`extension-packs-settings.md` E7, E8. Today a set request answers only at the end and nothing is pushed,
so another window, or a client whose connection dropped, cannot tell "installing" from "pending".

## Scope references
- `swe/features/extension-packs-settings.md` § Public contract 2, E7, E8
- `packages/protocol/src/messages.ts` (extension pack schemas, about `:959-1100`; `skills_changed` about `:1787` as the broadcast precedent)
- `packages/protocol/src/session-messages.test.ts` (`:755-807`)
- `packages/client/src/pistudio-client.ts` (`listExtensionPacks`/`setExtensionPacks`/`syncExtensionPacks` `:642-672`; `onSkillsChanged` as the listener precedent)
- `packages/client/src/pistudio-client.test.ts`, `packages/client/src/test-support/scripted-daemon.ts` (`:283-313`)

## What to build
- List and set responses: `syncInProgress: boolean` (optional in the schema, `.passthrough()` as the family is).
- `extensionSyncReportSchema`: `removed?: string[]`, `kept?: { identity, source, pack }[]`; failure entries `action?: string` (`"install" | "remove"` today). Statuses stay `z.string()`.
- `extension_packs_changed`: a real `sessionMessageSchema` member `{ type: "extension_packs_changed", reason: string }`.
- SDK: `onExtensionPacksChanged(handler): () => void`; the scripted daemon can emit it and answer the new fields.

## Out of scope
The daemon emitting any of this (task-003–task-005).

## Acceptance criteria
- [ ] The new fields and message parse; old payloads without them still parse.
- [ ] `onExtensionPacksChanged` receives the broadcast and its unsubscribe stops delivery.

## Test / verification plan
- `npm run build:protocol && npm run build:client`
- `npx vitest run packages/protocol/src/session-messages.test.ts packages/client/src/pistudio-client.test.ts`

## Notes
No external-client fixture covers this family; none is added.
