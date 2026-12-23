# Task 004 — Delete `packages/web-client`

- **Sprint:** sprints/sprint-207-sunset-ui-web-client
- **Status:** done
- **Type:** chore
- **Area:** repo
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-003

## Goal
The package is gone from the workspace, builds and version tooling.

## Scope references
- `packages/web-client/`
- root `package.json`, `package-lock.json`, `.dockerignore`
- `scripts/{set-version.mjs,publish.sh}`
- `packages/workbench/src/host/pdf.test.ts`

## What to build
- Remove the package, its scripts and its entries in the lockstep list.

## Acceptance criteria
- [x] `npm ci`, `npm run build` and `npm test` pass.

## Test / verification plan
- The three commands above.
