# Task 003 — Delete `packages/relay`

- **Sprint:** sprints/sprint-209-sunset-sdk-protocol-relay
- **Status:** done
- **Type:** chore
- **Area:** repo
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002, sprint-206/task-002, sprint-208/task-002

## Goal
The package is gone from the workspace, builds, publishing and CI.

## Scope references
- `packages/relay/`
- root `package.json`, `package-lock.json`, `tsconfig.json`, package `tsconfig.json` references
- `scripts/{publish.sh,set-version.mjs,build-binary.mjs}`
- `.github/workflows/desktop-{ci,release}.yml`

## What to build
- Publish order: protocol, client, server, cli.

## Acceptance criteria
- [x] `npm run publish -- --dry-run` in a throwaway worktree lists four packages.

## Test / verification plan
- `npm ci && npm run build && npm run typecheck && npm test`.
