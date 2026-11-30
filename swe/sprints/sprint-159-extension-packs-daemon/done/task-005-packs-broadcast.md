# Task 005 — Daemon: broadcast `extension_packs_changed`

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/server (extensions, bootstrap)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-004

## Goal
Every active session (direct and relay) receives `extension_packs_changed` after a selection is persisted
(`reason: "selection"`) and after every sync ends, whatever its trigger (`reason: "sync"`).

## Context / why
`extension-packs-settings.md` E8, P15: a panel in another window, or after a dropped connection, re-lists
on this push. Same pattern as `skills_changed`.

## Scope references
- `swe/features/extension-packs-settings.md` E8, § Behavior
- `packages/server/src/extensions/extensions-service.ts`, `extensions-rpc.ts` (`registerExtensionsHandlers` gets only `{service, logger}` today)
- `packages/server/src/daemon/bootstrap.ts` (`:302` service, `:654` handlers, `:~900` bootstrap sync)
- `packages/server/src/resources/resource-service.ts` (`broadcastChanged` as the precedent)

## What to build
- A broadcast hook given to `ExtensionsService` at construction (the active-sessions sender the resource service uses).
- Emit after `setSelectedPacks` persisted, and after each sync ends (including `noop`, `skipped`, bootstrap).
- Not registered in the dev bootstrap (the family is production-only).

## Acceptance criteria
- [ ] A set request yields `selection` then `sync` on every session, the caller included, before or alongside its answer.
- [ ] The bootstrap sync and a manual sync yield `sync`.
- [ ] Over a real WebSocket in `bootstrap.test.ts`, a second session receives both.

## Test / verification plan
- `npm run build:server`
- `npx vitest run packages/server/src/extensions packages/server/src/daemon/bootstrap.test.ts`
