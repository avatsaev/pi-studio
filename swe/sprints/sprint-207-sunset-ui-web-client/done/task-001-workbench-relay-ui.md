# Task 001 — Remove relay from the workbench

- **Sprint:** sprints/sprint-207-sunset-ui-web-client
- **Status:** done
- **Type:** refactor
- **Area:** workbench
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** sprint-206/task-001

## Goal
The UI offers this machine, an address and an SSH host only.

## Scope references
- `packages/workbench/src/host/types.ts`
- `packages/workbench/src/features/{daemons,onboarding,connection,settings}/`
- `packages/workbench/src/lib/connection/{connection-store,resolve-connect-target,connect-failure}.ts`
- `packages/workbench/src/test/test-daemons.ts`

## What to build
- Drop the `relay` kind, `pairingLink`, `errorReason`, the invalid-link marks, the pairing-link card and the connection bar's link field.
- `ConnectTarget` is a direct address.
- Drop `tweetnacl` from the package.

## Acceptance criteria
- [x] Add-daemon and onboarding show three choices.
- [x] No workbench source imports relay or pairing API from the SDK.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run packages/workbench`.
