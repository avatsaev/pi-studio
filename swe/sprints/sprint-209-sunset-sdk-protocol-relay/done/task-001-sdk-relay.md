# Task 001 — Remove relay transport and pairing from the SDK

- **Sprint:** sprints/sprint-209-sunset-sdk-protocol-relay
- **Status:** done
- **Type:** refactor
- **Area:** client
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-207/task-001, sprint-207/task-002, sprint-208/task-001

## Goal
The SDK has one transport.

## Scope references
- `packages/client/src/{relay-transport,pairing,index}.ts`, `pairing-link.vectors.json`

## What to build
- Delete the files and exports; drop the relay dependency.

## Acceptance criteria
- [x] `packages/client` depends on `protocol` only.

## Test / verification plan
- `npm run build:client`; `npx vitest run packages/client`.
