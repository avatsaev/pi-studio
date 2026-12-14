# Task 001 — Daemon: `file_copy_request`, `file_move_request.overwrite`, `fileCopy` flag

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** backlog
- **Type:** feature
- **Area:** server / files, protocol capabilities
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** none

## Goal
The daemon can copy a file or folder into a folder with VS Code naming, and a move can replace an
existing destination when asked.

## Scope references
- `swe/features/file-explorer-multi-select.md` § Public contract (`file_copy_request`, changed
  `file_move_request`), § Error handling (copy into itself, timeout), § TODO(verify) (overwrite of a
  non-empty folder: VS Code behaviour)
- `packages/server/src/files/file-explorer.ts` (`registerHandlers` ~l.90-120, `moveEntry` ~l.174-241,
  `deleteFile` ~l.351 `protected_path`, `expandHome` use), `packages/server/src/files/resolve-path.ts`
- `packages/server/src/daemon/bootstrap.ts`, `daemon/dev-bootstrap.ts` (registration)
- `packages/protocol/src/client-capabilities.ts` (`SERVER_FEATURES.fileCopy` + COMPAT, `addedIn` ≤
  server version)

## What to build
- Pure `copyName(base, isDirectory, taken: (name) => boolean)` → first free of `base`, `stem copy.ext`,
  `stem copy 2.ext`, … (no extension split for folders and dotfiles: `src copy`, `.env copy`).
- `file_copy_request {path, destinationDir}` → `{ok, path, destination}` / `{ok:false, error}` with codes
  `empty_path`, `not_found`, `not_a_directory`, `into_descendant`, `protected_path`, `unreadable`,
  `unsupported`, `failed`. Recursive copy preserving modes; symlinks copied as links; the chosen name
  is claimed exclusively (a name taken meanwhile moves to the next candidate, never overwrites).
- `file_move_request` optional `overwrite`: when the destination exists, remove it then rename; still
  refuse `same_path`, `into_descendant`, and `protected_path` for `/` and home.
- Register in both bootstraps; add `fileCopy` to `SERVER_FEATURES`.

## Out of scope
Batch RPCs (the client runs items one at a time); cancelling a running copy.

## Acceptance criteria
- [ ] Copying `a.txt` into its own folder three times yields `a copy.txt`, `a copy 2.txt`,
      `a copy 3.txt`; a folder copy is recursive with modes kept; a symlink stays a symlink.
- [ ] Copying a folder into itself or a descendant answers `into_descendant`.
- [ ] Move with `overwrite: true` replaces an existing file and an existing folder; without it,
      `exists` as before.
- [ ] Capabilities guard test passes.

## Test / verification plan
- `npx vitest run packages/server/src/files/file-explorer.test.ts packages/protocol/src/client-capabilities.test.ts`;
  `npm run build:server`; lint/fmt on changed files.
