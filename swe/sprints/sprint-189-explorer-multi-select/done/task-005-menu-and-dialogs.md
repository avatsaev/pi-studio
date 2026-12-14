# Task 005 — Context menu for selections, conflict dialog, multi-delete confirm

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** done
- **Type:** feature
- **Area:** workbench / files
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-004

## Goal
The context menu offers Cut, Copy, Paste, Copy Paths and Delete N items for a selection; a move onto
existing names asks Replace / Skip / Cancel once; deleting several items asks once.

## Scope references
- `swe/features/file-explorer-multi-select.md` § D2, § D3, § Context menu, § Running a batch
  (conflict step), § Delete
- `packages/workbench/src/features/files/FileContextMenu.tsx` (`openFileMenu` from `stores/ui-store.ts`,
  `remove()`), `packages/workbench/src/host/types.ts` (`HostDialogs.confirm`/`alert`; native on
  desktop, one at a time)
- `packages/ui-library/src/primitives/Dialog.tsx` (workbench Dialog for three buttons)

## What to build
- Right-click on a selected row → menu for the selection; on an unselected row → select it first.
- Single selection: today's items + Cut, Copy, Paste (folders, clipboard non-empty). Multi: Cut,
  Copy, Paste (folder target), Copy Paths (absolute, newline-joined, via `host.clipboard.writeText`),
  Delete N items. Open/Open in…/Download/Rename hidden for multi. Background menu: Paste. Copy items
  hidden without `fileCopy`.
- `ConflictDialog` (workbench `Dialog`): "N items already exist in <dir>" with Replace, Skip, Cancel;
  wired into the move path of `runBatch` (drop and cut/paste). Replace → `overwrite: true` for those
  items; Skip → those items left out; Cancel → nothing changes.
- Delete: one `dialogs.confirm` — single item keeps today's text; several: "Permanently delete N
  items? This cannot be undone." plus up to 5 names and "and N more"; failures in one `dialogs.alert`.
- The keyboard Delete (task-004) uses this confirm.

## Acceptance criteria
- [ ] Each menu shows exactly the spec's items for single, multi and background cases.
- [ ] Conflict dialog: each choice does what it says; Cancel changes nothing.
- [ ] Deleting 5 items asks once and removes them all; their tabs close.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/files`; `npm run build:workbench`; lint/fmt. Pure
  parts (menu item selection, confirm text) unit-tested; the rest in task-006's browser pass.

## Added during implementation (task-004 finding)
- The composer's path drop (`features/chat/composer-path-drop.ts`, `Composer.tsx`) reads `PATH_REF_MIME` as one path, but a multi-row explorer drag now sets it to newline-joined paths. Split on newlines and insert every path (existing single-path behaviour unchanged); add a unit test for the splitter.
- Right-click on an unselected row selects it first; `FileContextMenu` acts on the selection. Reuse `deleteConfirmText` (`batch-summary.ts`) and `deletePaths` (`explorer-actions.ts`); replace the conflict-skip step in `transfer()` (`explorer-actions.ts`) with the Replace/Skip/Cancel dialog and pass `overwrite` to `runBatch`.
