# Task 002 — Fixed-size dialog, loading overlay, readable errors

- **Sprint:** sprints/sprint-186-open-workspace-dialog
- **Status:** backlog
- **Type:** bugfix
- **Area:** workbench / workspace-picker
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001

## Goal
The Open Workspace dialog keeps one size and layout while browsing; loading never swaps the list
away; errors are readable and block Open.

## Context / why
The card has no fixed height and the list is clamped to 200–400 px, so the card grows and recentres
as folders fill up; every navigation replaces the list with "Loading…" (flicker); the New-folder row
pushes the list down. The seed effect also resets the browsed path when the active workspace changes
while the dialog is open.

## Scope references
- `swe/features/open-workspace-dialog.md` (whole spec)
- `packages/workbench/src/features/workspace-picker/OpenWorkspaceDialog.tsx`, `.module.css`
- `packages/workbench/src/hooks/use-explorer.ts` (query options)
- `packages/ui-library/src/primitives/Dialog.tsx`, `Dialog.module.css` (card is a flex column;
  `className` goes on the card; no height prop)

## What to build
- Card: width 640 (`width` prop) and height `min(560px, 80vh)` via `className` in the dialog's module
  CSS; the listing area is `flex: 1; min-height: 0; overflow-y: auto; position: relative`; remove the
  list's min/max height clamps.
- Query: keep the previous listing while the next loads (`placeholderData` for this dialog only; if
  `useExplorer` is shared with the explorer panel, add an option or a dialog-local hook over
  `fetchExplorerListing`, per the spec TODO(verify)).
- Spinner overlay inside the listing area after 150 ms of `loading-next`; rows dimmed and inert while
  loading. First load: spinner centred in the empty area.
- Render `stateMessage` centred in the listing area; disable Open and New folder per `canOpen` /
  `canCreateFolder`.
- New-folder editor and its error become the first row inside the listing area.
- Path field shows `data.path` after each completed navigation, keeps the typed text on error, and is
  not rewritten while the user types. Up uses `parentPath` of the resolved path.
- Seed the start path once per closed → open transition only.
- Design tokens only; no literal font sizes.

## Out of scope
Autocomplete (owner decision: no). Docs and the live check (task-003).

## Acceptance criteria
- [ ] The card's bounding box is identical for an empty folder, 10 folders and 800 folders.
- [ ] The path row and footer do not move when navigating or when opening the New-folder editor.
- [ ] During a slow load the previous rows stay visible, dimmed, with a spinner over them.
- [ ] Missing path and file path show the spec messages and disable Open.
- [ ] Changing the active workspace while the dialog is open does not reset the browsed path.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/workspace-picker`; `npm run build:workbench`;
  `npx oxlint` / `npx oxfmt` on changed files (token tests in the workbench suite pass).
- Browser check happens in task-003.

## Notes
Keep `.name` ellipsis. A very long path scrolls inside the path field; the card never widens.
