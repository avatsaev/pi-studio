# Task 003 — Daemon: Context settings file, RPC, broadcast

- **Sprint:** sprints/sprint-192-auto-maintenance-settings
- **Status:** done            # backlog | in_progress | blocked | done — MUST match the folder the file is in
- **Type:** feature
- **Area:** server
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-002

## Goal
The daemon stores the settings in `$PI_STUDIO_HOME/context-settings.json`, answers the RPCs, and
broadcasts changes; the file is what the Pi extension reads.

## Scope references
- `swe/features/context-shake.md` § Settings → Storage, D10, § Limits
- `packages/server/src/viewers/viewer-settings-state.ts`, `viewer-settings-rpc.ts` (pattern: file
  state, corrupt set-aside, RPC + broadcast)
- `packages/server/src/daemon/bootstrap.ts`, `dev-bootstrap.ts` (registration, `contextSettings` flag)

## What to build
- `context/context-settings-state.ts`: load (missing → defaults: enabled true, shake then summarize,
  −1, −1), validate, atomic write (temp + rename, 0600), corrupt file set aside as
  `context-settings.json.corrupt-<timestamp>`.
- `context/context-settings-rpc.ts`: get, set (partial merge, validation → `invalid`), broadcast
  `context_settings_update` to every session after a write.
- Export the file path for the Pi spawn env (task-004) as `CONTEXT_SETTINGS_ENV =
  "PI_STUDIO_CONTEXT_SETTINGS"`.
- Root `AGENTS.md` persistence layout line (or note for task-007).

## Acceptance criteria
- [ ] Tests: defaults without a file; partial set merges; invalid refused and nothing written; corrupt
      file set aside; a set broadcasts once; the file is never seen half-written.

## Test / verification plan
- `npx vitest run packages/server/src/context`; `npm run build:server`.
