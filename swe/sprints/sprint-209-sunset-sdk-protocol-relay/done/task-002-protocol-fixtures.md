# Task 002 — Retire the relay fixtures

- **Sprint:** sprints/sprint-209-sunset-sdk-protocol-relay
- **Status:** done
- **Type:** refactor
- **Area:** protocol
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Published fixtures describe only what a client can use.

## Scope references
- `packages/protocol/fixtures/external-clients/` (`relay/`, `README.md`, `CHANGELOG.md`)
- `packages/protocol/src/endpoint.ts`
- `swe/architecture/external-client-fixtures.md`

## What to build
- Delete `relay/`, bump `formatVersion`, add a dated entry.
- Remove the `relay://` endpoint kind.
- R10: keep the `transport` enum value with a comment.

## Acceptance criteria
- [x] Layer A and Layer B fixture tests pass.

## Test / verification plan
- `npm run fixtures:update -w @av-pi-studio/protocol`; `npx vitest run packages/protocol packages/server/src/daemon/external-fixtures-e2e.test.ts`.
