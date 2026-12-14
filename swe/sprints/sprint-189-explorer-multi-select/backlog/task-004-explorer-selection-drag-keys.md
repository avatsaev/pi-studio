# Task 004 — Explorer: multi-select clicks, highlight, multi-item drag, keyboard

- **Sprint:** sprints/sprint-189-explorer-multi-select
- **Status:** backlog
- **Type:** feature
- **Area:** workbench / files
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-003

## Goal
The Project panel selects like VS Code (Ctrl/Cmd+click, Shift+click), drags a whole selection, and
handles Ctrl/Cmd+C/X/V/A, Delete, Cmd+Backspace and Escape when it has focus.

## Scope references
- `swe/features/file-explorer-multi-select.md` § D1, § Selection model, § Keyboard, § Clipboard,
  § Drag and drop
- `packages/workbench/src/stores/explorer-store.ts` (`selected` ~l.49 → selection/anchor/focus/clipboard)
- `packages/workbench/src/features/files/FileExplorer.tsx` (row click, `handleDragStartRow`, `MOVE_MIME`,
  `dragSourceRef`, `handleDrop`, `moveDropped`, `createTargetDir`), `TreeNode.tsx`,
  `FileExplorer.module.css`
- `packages/workbench/src/hooks/use-shortcuts.ts` (dialog-open check, `editsText`)
- `swe/features/file-explorer-improvements.md` § 9 (amended: container focus only, rows not focusable)

## What to build
- Store: replace `selected` with `{selection, anchor, focus}` driven by task-002's functions, plus
  `clipboard: {mode, paths} | null`; prune on listing changes (after a running batch ends); every old
  `selected` reader migrated (New File/Folder target = focused row's folder).
- Row clicks: modifiers per platform (Cmd on macOS, Ctrl elsewhere); modified clicks never open or
  toggle expansion. `.selected` on every selected row; focus outline on the focused row while the
  container has focus; cut rows dimmed.
- Drag: a selected row drags `topmost(selection)`, an unselected row selects itself first;
  `MOVE_MIME` = JSON array, `dragSourceRef` the same array; `PATH_REF_MIME` all paths newline-joined;
  `EXTERNAL_DRAG_MIME.path` only for one file. Drop legality via `dropTarget`; Alt/Option at drop →
  copy (when `fileCopy`). Drops run through `runBatch`; a move with conflicts awaits task-005's dialog
  (until then: skip conflicts).
- Keyboard on the focusable scroll container, ignored in inline editors and while a dialog is open.
  Ctrl/Cmd+V pastes into the paste target (focused folder, else focused file's parent, else root);
  Delete calls the delete flow (confirm wording in task-005; until then reuse the current confirm with
  a count).
- Design tokens only.

## Out of scope
Context menu items and the conflict dialog (task-005).

## Acceptance criteria
- [ ] In a browser: Ctrl/Cmd+click and Shift+click select as the spec says; plain click behaves as
      today; root never selected.
- [ ] Dragging three selected rows onto a folder moves all three.
- [ ] Shortcuts fire only with focus in the explorer, never in the composer, an inline editor or a
      dialog.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/files packages/workbench/src/stores`;
  `npm run build:workbench`; lint/fmt. Full browser pass in task-006.
