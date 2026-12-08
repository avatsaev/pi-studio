# Task 002 — Drafts persisted in `host.storage`

- **Sprint:** sprints/sprint-176-prompt-history-drafts
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** none

## Goal
Composer drafts survive a reload and an app restart.

## Scope references
- `swe/features/composer-prompt-history.md` § Public contract (draft persistence), § Behavior (Drafts), § Error handling
- `packages/workbench/src/stores/draft-store.ts` (+ test), its startup seeding site, session delete/archive in `stores/session-store.ts` or its caller
- `packages/workbench/src/host/types.ts` (`storage` contract, read only)

## What to build
- Key `pi-studio-composer-drafts`, shape `{version:1, drafts: Record<sessionId,{text, updatedAt}>}`.
- Pure `parseDrafts(raw)` and `pruneDrafts(drafts, liveIds, now)` (empty, deleted, >30 days, cap 200).
- Seed at startup before the first composer renders; write-through debounced 500 ms, flushed on `pagehide`; `set_editor_text` persists like typing; delete on session delete/archive.
- Bad shape → empty, logged once.

## Out of scope
- Images; live sync between windows.

## Acceptance criteria
- [ ] A typed draft is back after a reload (browser) and a desktop restart.
- [ ] Unit tests for parse (bad shapes) and prune.

## Test / verification plan
- `npm run build:workbench`; `npx vitest run <changed test files>`; `npx oxfmt <changed files>`; `npm run lint`.
