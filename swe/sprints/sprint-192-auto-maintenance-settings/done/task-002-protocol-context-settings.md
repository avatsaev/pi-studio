# Task 002 — Protocol and SDK: `context_settings_*`, `contextSettings`

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** protocol / client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Wire contract and SDK for reading, changing and following the daemon-wide Context settings.

## Scope references
- `swe/features/context-shake.md` § Settings (Context category), § Protocol (`context_settings_*` rows), D9, D10
- `packages/protocol/src/messages.ts` (`daemon_update_settings` / autoCheck pattern ~l.1905-1945;
  push families with real schemas, e.g. `viewer_settings_update`)
- `packages/protocol/src/client-capabilities.ts`, `packages/protocol/fixtures/external-clients/`
- `packages/client/src/pistudio-client.ts`

## What to build
- `context_settings_request {}` → `context_settings_response {compaction: {enabled, methodOrder:
  "shake_then_summarize" | "summarize_only", thresholdPercent, thresholdTokens}}`
  (`thresholdPercent` −1 or 10–95; `thresholdTokens` −1 or 25,000–500,000).
- `context_settings_set_request {compaction: partial}` → same response with effective values; invalid
  → `rpc_error invalid`.
- `context_settings_update` broadcast with a real schema; feature flag `contextSettings` (`COMPAT`).
- Fixtures (additive); SDK `getContextSettings`, `setContextSettings`, `onContextSettingsUpdate`.

## Acceptance criteria
- [ ] Schema tests accept valid values and reject out-of-range ones; fixtures test passes; SDK test.

## Test / verification plan
- `npx vitest run packages/protocol packages/client`; `npm run build:protocol && npm run build:client`.
