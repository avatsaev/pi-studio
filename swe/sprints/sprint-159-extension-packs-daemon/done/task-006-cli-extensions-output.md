# Task 006 — CLI: off packs, removed and kept lines

- **Sprint:** sprints/sprint-159-extension-packs-daemon
- **Status:** done
- **Type:** feature
- **Area:** packages/cli
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-001, task-003, task-004

## Goal
`pi-studio extensions list` shows packs that are off, and `select` prints what was removed and kept.

## Context / why
`extension-packs-settings.md` § Public contract 5. The list response now holds every pack (task-003) and
the report gains `removed`/`kept`/`action` (task-004).

## Scope references
- `swe/features/extension-packs-settings.md` § Public contract 3 and 5
- `packages/cli/src/extensions-commands.ts` (`renderExtensionsList`, `renderSyncReport`, `exitCodeForSetResponse`), `extensions-commands.test.ts`
- `packages/cli/README.md` (the `extensions` section)

## What to build
- List: unselected packs marked "(off)"; entry statuses `not_selected` and `left_installed` shown with the spec's words.
- Report: `removed N`, kept lines (`kept <source> (<pack>): changed by you`), remove failures prefixed by the action.
- Exit codes unchanged; a failed remove makes the outcome `partial`/`failed` as for installs.
- README example uses `science`.

## Acceptance criteria
- [ ] Rendering tests cover an off pack, a removed entry, a kept entry and a failed remove.

## Test / verification plan
- `npm run build:cli`
- `npx vitest run packages/cli/src/extensions-commands.test.ts`

## Notes
From 159/t003's summary: `extensions list --local` (`packages/cli/src/extensions-commands.ts` near `:166`) calls `planSync` directly and so lists only `core` and selected packs, with no `syncInProgress`. Make the local list show unselected packs too (reuse `describeUnselected` from `packages/server/src/extensions/sync-planner.ts` through the `@av-pi-studio/server` extension-planning modules the CLI already imports for this command, the narrow exception in root `AGENTS.md`).
