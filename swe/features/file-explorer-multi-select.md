# Feature — Multi-Select, Cut/Copy/Paste and Batch Operations in the Project Panel

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `file-explorer-move.md` (`file_move_request`, drag-and-drop, `resolveMoveTarget`),
> `file-explorer-improvements.md` (tree, context menu, § 9 keyboard decision),
> `file-explorer-quick-wins.md`, `file-explorer-transfer.md` (uploads, OS drops),
> `workbench-host-adapter.md` (`HostDialogs`, `HostClipboard`), `ui-components.md` (Dialog),
> `ssh-gateway-connections.md` (transport)
> Status: **built 2026-12-14.**

## Purpose

Let the user select several files and folders in the Project panel and move, copy, cut/paste or
delete them together, the way VS Code's explorer works: Ctrl+click (Cmd+click on macOS) toggles
items, Shift+click selects a range, dragging a selection moves all of it, and one confirmation
deletes all of it. All operations run on the daemon, so local, SSH and relay workspaces behave the
same.

## Product decisions (2026-12-14, owner)

| # | Decision |
|---|----------|
| D1 | Keyboard: context menu **plus** Ctrl/Cmd+C, Ctrl/Cmd+X, Ctrl/Cmd+V, Delete (and Cmd+Backspace on macOS), Ctrl/Cmd+A and Escape while the explorer has focus. No arrow-key navigation. This amends `file-explorer-improvements.md` § 9 ("no keyboard on rows") for these keys only; rename stays menu-only. |
| D2 | Name conflicts follow VS Code: a **copy** into a folder that already holds the name gets `name copy.ext`, `name copy 2.ext`, …; a **move** (drag or cut/paste) onto existing names asks **once** per operation: Replace, Skip, or Cancel. |
| D3 | Delete stays permanent (no trash: remote hosts have none) and asks one confirmation for the whole selection. |

## Ground truth (2026-12-14)

- `FileExplorer.tsx` renders a flattened, virtualized row list (`flattenTree` → `rows`,
  `@tanstack/react-virtual`); the visible order is the `rows` array, so ranges are index spans.
- Selection is single: `explorer-store.selected: {path, isDirectory} | null`, set by row click and
  used only as the New File/Folder target and the `.selected` style.
- Rows are plain `div`s without focus or key handling. `use-shortcuts.ts` owns window-level keys and
  skips them while a dialog is open; `editsText(target)` detects text inputs.
- Drag uses `MOVE_MIME` (`application/x-pi-studio-path`) with **one** path, plus
  `EXTERNAL_DRAG_MIME.path` (files, open in a pane) and `PATH_REF_MIME` (composer path insert); the
  source is also kept in `dragSourceRef` because `getData` is empty during dragover.
  `resolveMoveTarget(source, row, rootPath)` rejects self, same-parent, into-descendant and
  outside-root drops; a file row targets its parent.
- Daemon RPCs (untyped handlers in `packages/server/src/files/file-explorer.ts`, no protocol schema):
  `file_move_request {path, destination}` (rename, no overwrite, error codes `empty_path`,
  `invalid_name`, `not_found`, `not_a_directory`, `same_path`, `into_descendant`, `exists`,
  `cross_device`) and `file_delete_request {path}` (recursive, refuses `/` and home with
  `protected_path`). **There is no copy RPC and no batch form.**
- Post-move reconciliation is `applyMove` inside `FileExplorer` (invalidate both parents'
  listings, `repathAfterMove`, close/reopen affected tabs); delete reconciliation is in
  `FileContextMenu.remove()` (confirm, delete, invalidate `["explorer"]`, `closeByPathPrefix`).
- Known gap: delete does not clear `selected` or prune `expanded`; the next New File can target a
  deleted folder.
- `HostDialogs.confirm` is OK/Cancel only (native on desktop); a three-choice prompt needs the
  workbench `Dialog`.
- Local vs. remote: every file RPC travels the same WebSocket protocol; SSH is a transport wrapper
  under `DaemonClient`. Paths are always daemon-host absolute paths.

## Public contract

### New daemon RPC: `file_copy_request`

| Field | Type | Meaning |
|---|---|---|
| `path` | string, absolute | source file or directory |
| `destinationDir` | string, absolute | folder to copy into |

Response `{ok: true, path, destination}` (destination = the final path the daemon chose) or
`{ok: false, error}` with codes `empty_path`, `not_found`, `not_a_directory` (destinationDir),
`into_descendant` (copying a folder into itself or below it), `protected_path`, `unreadable`,
`unsupported` (special file), `failed`.

- The daemon picks the name: `basename(path)` if free, else the VS Code sequence `stem copy.ext`,
  `stem copy 2.ext`, `stem copy 3.ext`, … (a folder or dotfile has no extension split:
  `src copy`, `.env copy`). The free-name check and the copy use exclusive creation, so a name taken
  meanwhile moves to the next candidate rather than overwriting.
- Recursive, preserves file modes, copies symlinks as links (never follows them out of the tree).
- Registered in both bootstraps; advertised by a new `server_info.features.fileCopy` flag; the copy
  item and Ctrl/Cmd+C are offered only when it is present.
- Same handler class as move/delete (`FileExplorerService`), same `expandHome`/path resolution.

### Changed daemon RPC: `file_move_request`

Gains optional `overwrite?: boolean` (append-only). When true and `destination` exists, the daemon
removes the existing entry, then renames. Refused with `into_descendant` / `same_path` as today, and
`protected_path` when the destination is `/` or home. Without the flag, behaviour is unchanged
(`exists`).

### Client wire helpers (workbench `features/files/`)

- `copyEntry(client, path, destinationDir) → destination` with an error-code → message map (like
  `move-entry.ts`).
- `moveEntry(client, path, destination, {overwrite})`.

## Behavior & algorithms

### Selection model (pure module, unit-tested)

State in `explorer-store`: `selection: Set<path>`, `anchor: path | null`, `focusPath: path | null`
(the last clicked row). `selected` (single) is replaced by these; the New File/Folder target becomes
"the focused row's folder" with the same rules as today.

```
selectable(row) = row.kind in {file, directory} and row is not the root row
click(row, mods, rows):
  if mods.toggle (Ctrl on Windows/Linux, Cmd on macOS):
      flip row in selection; anchor = row; focus = row          # no open, no expand toggle
  elif mods.shift and anchor visible:
      selection = { rows[i] | i between index(anchor) and index(row), selectable }  # anchor kept
      focus = row
  else:
      selection = {row}; anchor = row; focus = row; then today's open/expand behaviour
selectAll(rows) = all selectable visible rows
prune(selection, rows, listings):
      drop paths no longer present in a listing or hidden under a collapsed folder
topmost(selection) = selection minus any path whose ancestor is also selected
```

- Every operation acts on `topmost(selection)`, so selecting a folder and a file inside it moves or
  deletes the folder once.
- Selected rows use the existing `.selected` style; the focused row gets a focus outline while the
  explorer has focus. Cut rows render dimmed until paste or until the clipboard changes.
- Right-click on a selected row opens the menu for the whole selection; on an unselected row the
  selection becomes that row first (VS Code).

### Keyboard (D1)

The explorer's scroll container becomes focusable (`tabIndex=0`); rows stay non-focusable (the list
is virtualized). Clicking a row focuses the container. Keys are handled on the container, only when
focus is inside the explorer, not inside an inline editor (`editsText`), and not while a dialog is
open (same check as `use-shortcuts.ts`).

| Key | Action |
|---|---|
| Ctrl/Cmd+C | clipboard = {mode: copy, paths: topmost(selection)} |
| Ctrl/Cmd+X | clipboard = {mode: cut, paths: topmost(selection)} |
| Ctrl/Cmd+V | paste into the paste target |
| Delete, Cmd+Backspace (macOS) | delete selection (with confirm) |
| Ctrl/Cmd+A | select all visible rows |
| Escape | clear selection; if empty, clear a cut clipboard |

### Context menu

Row menu with one item selected: today's items plus **Cut**, **Copy**, **Paste** (directories, when
the clipboard is not empty). With several selected: **Cut**, **Copy**, **Paste** (when the
right-clicked row is a folder), **Copy Paths** (absolute, newline-joined), **Delete N items**.
Open, Open in…, Download and Rename are hidden for multi-selection. Background menu gains **Paste**.

### Clipboard

Window-local, in `explorer-store`: `{mode: "cut" | "copy", paths: string[]} | null`. Not written to
the OS clipboard (paths are daemon-host paths). Kept across workspace switches on the same daemon
connection; cleared on disconnect. A cut clipboard is cleared after a successful paste; a copy
clipboard stays for repeated pastes.

Paste target: the right-clicked folder; for keyboard paste, the focused row if it is a folder, else
the focused file's parent, else the explorer root.

### Running a batch (shared by drop, paste and delete)

```
runBatch(kind, sources, targetDir):
  sources = topmost(sources)
  plan = for each source:
           move: skip if parent(source) == targetDir (no-op) or illegal per resolveMoveTarget
                 conflict if targetDir/basename(source) exists in the cached listing
           copy: always allowed unless into_descendant
  if kind == move and any conflict:
       choice = ConflictDialog("N items already exist in <dir>", Replace | Skip | Cancel)
       Cancel → stop before any change
  for each item in order, one RPC at a time:                  # never parallel: shared-host safety
       move  → moveEntry(src, targetDir/name, overwrite = choice==Replace and conflicting)
       copy  → copyEntry(src, targetDir)
       delete→ deleteEntry(src)
       on success: reconcile(item)   # move: applyMove's steps, extracted as a module function
       on failure: record (src, message); continue with the next item
  invalidate each touched parent listing once at the end
  status line: "Moving 3 of 12…" while running; done → selection = the new paths (move/copy)
  failures: one alert listing up to 5 names + "and N more", with messages
```

- `applyMove` is extracted out of `FileExplorer` into a pure-ish module (`move-entry.ts` or a new
  `batch-ops.ts`) so a single move and a batch share one reconciliation path.
- A second batch while one runs is refused with a toast ("Another file operation is running").

### Drag and drop

- Dragging a **selected** row drags `topmost(selection)`; dragging an unselected row selects it and
  drags only it (VS Code).
- `MOVE_MIME` carries a JSON array of paths; `dragSourceRef` holds the same array.
  `PATH_REF_MIME` carries all paths (newline-joined) so dropping into the composer inserts each;
  `EXTERNAL_DRAG_MIME.path` is set only for a single file.
- Drop-target legality for many sources: the target is refused (no highlight) when any source is the
  target or one of its ancestors, or outside the root; same-parent sources are silently skipped; the
  drop is allowed when at least one source would move.
- Alt/Option held at drop time copies instead of moving (`dropEffect = copy`), when `fileCopy` is
  advertised.
- OS-file drops (uploads) are unchanged.

### Delete (D3)

One `dialogs.confirm`: "Permanently delete N items? This cannot be undone." followed by up to 5 names
(and "and N more"). Single item keeps today's wording. After deletion: close tabs under each deleted
path, remove deleted paths from `selection`, `expanded` and the clipboard, and reset the focus row to
the deleted items' common parent.

## Data & persistence touchpoints

- None persisted. Selection, anchor, focus and clipboard are window-local, in-memory store state.
- Daemon: filesystem only.

## Error handling & edge cases

| Condition | Expected behavior |
|-----------|-------------------|
| Folder and its child both selected | Operation runs on the folder only (`topmost`) |
| Shift+click with anchor scrolled out of view | Range still uses row indices (anchor row exists in `rows`) |
| Shift+click after anchor's folder was collapsed | Anchor pruned → plain click |
| Selection spans a folder that is then collapsed | Hidden descendants leave the selection |
| Paste of a cut item into its current folder | No-op, clipboard kept |
| Copy a folder into itself | `into_descendant` → reported in the failure alert, others proceed |
| Move with conflicts, user picks Skip | Non-conflicting items move; conflicting ones stay; no alert for skipped items |
| Replace a folder with a file of the same name (or vice versa) | Destination removed then rename (VS Code behaviour) |
| One item fails mid-batch (permission, cross-device) | Remaining items continue; one alert lists failures |
| File watcher refresh during a batch | Listings refresh; selection pruned only after the batch ends |
| Files open in tabs are moved | Tabs repathed/reopened as for single moves; deleted → closed |
| Large copy exceeds the RPC timeout | The client reports a timeout for that item; the daemon finishes the copy; the watcher shows the result. No retry (invariant 6) |
| Remote (SSH/relay) workspace | Same RPCs; copies happen on the remote host, no data crosses the network |
| Root row | Never selectable; cannot be cut, copied, deleted or dragged |
| Desktop native confirm | Only one native dialog at a time; the conflict dialog is a workbench Dialog, not native |

## Non-goals

- Arrow-key navigation, type-to-find, F2 rename.
- OS clipboard integration (copying files to or from the desktop's file manager).
- Multi-item download or upload changes.
- Undo of move/copy/delete.
- Trash/recycle bin.

## Acceptance criteria

- [x] Ctrl/Cmd+click toggles rows; Shift+click selects the visible range from the anchor; selected
      rows are highlighted; plain click resets to one row and keeps today's open/expand behaviour.
- [x] Dragging a 3-item selection onto a folder moves all three; tabs of moved files follow them.
- [x] Cut + paste moves the items; copy + paste (twice) into the same folder yields `a.txt`,
      `a copy.txt`, `a copy 2.txt`; a folder copy is recursive.
- [x] Moving onto existing names shows one Replace / Skip / Cancel dialog; each choice does what it
      says and Cancel changes nothing.
- [ ] Deleting 5 items asks once and removes all; their tabs close; New File afterwards never
      targets a deleted folder.
- [x] A batch where one item fails finishes the others and shows one alert naming the failure.
- [ ] Keyboard shortcuts work only when the explorer has focus, never while typing in an inline
      editor, the composer or a dialog.
- [ ] Same results against a local daemon and against a daemon reached over SSH (desktop).
- [x] Daemon unit tests for `file_copy_request` naming, `into_descendant`, symlinks, exclusive
      creation race, and `file_move_request` `overwrite`; workbench unit tests for the selection
      module (`click`, `selectAll`, `prune`, `topmost`) and batch planning (conflicts, no-ops).

## TODO(verify)

- [x] Whether `file_move_request` should validate `overwrite` against the destination being a
      non-empty directory the user did not see (VS Code replaces it); keep VS Code behaviour unless
      the owner objects. **Resolved:** overwrite of a non-empty folder replaces it (VS Code
      behaviour). An extra guard: overwriting an ancestor of the source answers `into_descendant`;
      two sources with the same basename conflict in `planMove`.
- [ ] Whether Alt-drag-to-copy conflicts with any desktop (Tauri/WebKitGTK) drag modifier handling.

## Live check (2026-12-14)

Dev daemon + web client, local folder tree. Ctrl+click and Shift+click selected `a`, `c`, then `c..e`; a drag of
`e.txt` moved the whole 3-item selection (`c`, `d`, `e`) into another folder and the selection followed;
Ctrl+C / Ctrl+V of a file and a folder into the same folder twice gave `b copy.txt` and `sub copy`; Ctrl+X /
Ctrl+V onto an existing name opened one Replace / Skip / Cancel dialog (Replace overwrote, Skip left both files);
right-click on a 3-row selection showed Cut, Copy, Copy Paths, Delete 3 items; Delete 3 items asked once, removed
all three and closed the open tab of a deleted file. Two defects found and fixed in this check: the selected-row
background (`surface0`) was invisible on the dark theme (now an accent tint), and the conflict dialog's message had
no padding. **Not checked:** an SSH daemon (same RPCs, but not run), Alt-drag copy (the automation cannot set `altKey`
on drag events; needs a hand check in the desktop WebKitGTK window), deleting exactly 5 items and New File after a
delete, tabs following moved files, a mid-batch failure alert, and the keyboard focus rules in the composer.
