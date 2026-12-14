# Task 001 — Pure picker state: listing states, messages, parent path

- **Sprint:** sprints/sprint-186-open-workspace-dialog
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / workspace-picker
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** none

## Goal
The Open Workspace dialog's decisions (which state the listing area shows, the message for each
error, whether Open/New folder are allowed, where Up goes) live in one pure, unit-tested module.

## Context / why
Today the dialog shows raw daemon codes ("Error: not_found"), keeps Open enabled for a missing path
or a file, and computes Up by string slicing (a literal `~` goes to `/`). The UI task (task-002)
renders whatever this module decides.

## Scope references
- `swe/features/open-workspace-dialog.md` § States inside the listing area, § Path field,
  § Seed and navigation fixes, § TODO(verify) (file result shape)
- `packages/workbench/src/features/workspace-picker/OpenWorkspaceDialog.tsx` (current inline logic)
- `packages/workbench/src/hooks/use-explorer.ts` (`fetchExplorerListing`, result shapes)
- `packages/server/src/files/file-explorer.ts` `listOrPreview` (error codes, file preview result)

## What to build
- Create `packages/workbench/src/features/workspace-picker/picker-state.ts`:
  - `listingState(input) → "loading-first" | "loading-next" | "empty" | "list" | "not_found" | "unreadable" | "file" | "error"`
    from the query's `isFetching`, `isPlaceholderData`, `data`, `error`.
  - `stateMessage(state, code?) → string | null` with the spec's copy ("This folder doesn't exist.",
    "Pi Studio can't read this folder.", "That's a file, not a folder.", "Couldn't load this folder.",
    "No subfolders").
  - `canOpen(state)` / `canCreateFolder(state)`: true only for `list` and `empty`.
  - `parentPath(resolvedPath) → string`: parent of an absolute resolved path; `/` stays `/`.
- Resolve the spec TODO(verify) on the file result shape and record the answer in the spec.

## Out of scope
Rendering, CSS, the query options (task-002).

## Acceptance criteria
- [ ] Every state in the spec table maps to exactly one `listingState` and the spec's message.
- [ ] A file path result yields `file`; Open and New folder are disallowed for every error state.
- [ ] `parentPath("/home/me")` is `/home`, `parentPath("/")` is `/`.

## Test / verification plan
- Tests: `packages/workbench/src/features/workspace-picker/picker-state.test.ts`;
  `npx vitest run packages/workbench/src/features/workspace-picker`.
- `npm run build:workbench`; `npx oxlint` and `npx oxfmt` on the changed files.
