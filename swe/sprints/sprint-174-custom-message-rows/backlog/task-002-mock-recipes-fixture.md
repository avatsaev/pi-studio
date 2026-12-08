# Task 002 — Mock provider: `#ext` recipes; external fixture; e2e case

- **Sprint:** sprints/sprint-174-custom-message-rows
- **Status:** backlog
- **Type:** test
- **Area:** packages/server (mock provider, e2e), packages/protocol fixtures
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001

## Goal
Credential-free scripted messages exercise every view, the cut, and stacking, and the new wire fields are pinned
by an external fixture.

## Scope references
- `swe/features/custom-message-rows.md` § Mock provider, § Wire (fixture bullet), § Test plan (Server)
- `packages/server/src/agent/providers/mock/ext-script.ts`; `packages/protocol/fixtures/external-clients/README.md`

## What to build
- `ext-script.ts`: `#ext details`, `#ext details:big`, `#ext markup`, `#ext stack` exactly as the spec's table
  (texts and types verbatim; `#ext markup` has five messages incl. `{}`); `EXT_SCRIPT_RECIPES` and help text.
  `#ext custom` unchanged.
- Fixture `agent_stream.custom_message.details.json` recorded from `#ext details` (`since` = the next release,
  no `formatVersion` bump; manifest entry); `npm run fixtures:update -w @av-pi-studio/protocol`.
- `packages/server/src/daemon/extension-activity-e2e.test.ts`: a `#ext details` case (live event and a refetch
  both carry `details`).

## Acceptance criteria
- [ ] Each recipe emits the spec's messages in order inside one turn; `#ext help` lists them.
- [ ] Layer A (`packages/protocol/src/external-fixtures.test.ts`) and Layer B
      (`packages/server/src/daemon/external-fixtures-e2e.test.ts`) pass; `agent_stream.custom_message.json` unchanged.

## Test / verification plan
- `npx vitest run` on `packages/server/src/agent/providers/mock/ext-recipes.test.ts`, the two fixture tests and the e2e file; `npm run build:server`; scoped fmt and lint.
