# Feature (UI) — Stable Open Workspace Dialog

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `ui-components.md` (Dialog, TextInput, Button), `workspace-ui.md` (open workspace
> flow), `file-explorer-transfer.md` (`file_explorer_request` / `listOrPreview`),
> `projects-workspaces.md`
> Status: **built 2026-12-14.**

## Purpose

The Open Workspace dialog (`packages/workbench/src/features/workspace-picker/OpenWorkspaceDialog.tsx`)
changes size and flickers while the user browses folders. It must keep one size and one layout from
open to close, whatever the folder holds (0, 10 or several hundred subfolders), and show loading
without moving anything. Typing a path and pressing Enter or Go keeps working, with clear feedback
for bad paths. The same component serves the web client and the desktop app (no desktop variant),
for local, SSH and relay daemons alike: it always browses the daemon host's filesystem.

## Ground truth (2026-12-14)

- The card has no fixed height: `Dialog.module.css` `.dialog` is `width: 500px; max-height: 70vh`,
  a flex column, and the list (`.list`) is `flex: 1; min-height: 200px; max-height: 400px`. The card
  grows from ~200 px to ~400 px of list as folders fill up, and the centred card moves on both edges.
- Every navigation uses a new query key (`rpcKeys.explorer(path)`) without previous data, so the
  list is replaced by "Loading…" on each step and then by the new rows: the flicker.
- The create-folder row (`.createRow`, `.createError`) is inserted above the list and pushes it
  down.
- Errors render the raw daemon code ("Error: not_found"). "Open this folder" stays enabled for a
  missing path or a file.
- Typed navigation exists: Enter or Go calls `navigate(inputValue.trim())`; `~` is expanded by the
  daemon.
- The seed effect re-runs when `client`, `activeWorkspaceCwd` or `uiCwd` change while the dialog is
  open, resetting the path the user browsed to.
- The dialog shows the requested path, not the daemon's resolved `data.path` (symlinks, `~`).
- A path naming a file makes `file_explorer_request` return a file preview, not an error.
- Owner decision (2026-12-14): no autocomplete; keep Enter/Go.

## Public contract

No wire or SDK change. Component-level contract:

| Element | Position | Rule |
|---|---|---|
| Header (title, close) | fixed top | unchanged |
| Path row (Up, path field, Go, New folder) | fixed below header | never moves; height constant |
| Listing area | fills the rest | the only scrolling region; fixed height from the card |
| Footer (Cancel, Open this folder) | fixed bottom | never moves |

- Card size: width **640 px** (`max-width: 90vw`), height **`min(560px, 80vh)`**, set on the card
  via the Dialog's `className` (the primitive has no height prop; add one only if a second dialog
  needs it). Values are design tokens or the dialog's own module CSS; no literal font sizes.
- Listing area: `flex: 1; min-height: 0; overflow-y: auto; position: relative`. No `min-height` /
  `max-height` clamps.

## Behavior & algorithms

### Loading without resizing

```
query = useExplorer(path) with placeholderData = previous listing   # this dialog only
showSpinner = query.isFetching and query.isPlaceholderData, after a 150 ms delay
render listing area:
  rows = placeholder rows while loading, else current rows
  if showSpinner: overlay a centred spinner over the listing area, rows dimmed and inert
  first open (no previous data): spinner centred in the empty listing area
```

The overlay is absolutely positioned inside the listing area, so nothing around it moves. Folder
clicks are ignored while a load is in flight (the dimmed rows are inert), so a double click cannot
navigate twice from stale rows.

### States inside the listing area (all centred in the same fixed box)

| State | Content |
|---|---|
| Loading (first) | spinner |
| Loading (next) | previous rows dimmed + spinner overlay |
| Empty folder | "No subfolders" |
| `not_found` | "This folder doesn't exist." |
| `unreadable` / permission | "Pi Studio can't read this folder." |
| result is a file | "That's a file, not a folder." |
| other / transport error | "Couldn't load this folder." + the daemon code in muted text |

Error and file states disable **Open this folder** and **New folder**; Up stays enabled so the user
can climb out.

### Path field

- Enter or Go navigates to the trimmed text; trailing slashes are stripped (existing `navigate`).
- After a successful load the field shows the daemon's resolved path (`data.path`), so `~/src`
  becomes `/home/me/src` and a symlinked folder shows where it points. The field is not rewritten
  while the user is typing (only on a completed navigation).
- On an error the field keeps the user's text, so it can be corrected.
- Escape in the field closes the dialog (unchanged Dialog behaviour).

### Create folder without moving the layout

The New-folder editor renders as the **first row inside the listing area** (scrolled into view),
not as a row above it. Its error text appears inline in that row.

### Seed and navigation fixes

- The start path is seeded **once per open** (on the closed → open transition), never on later
  changes of `activeWorkspaceCwd`, `uiCwd` or `client`.
- Up on a literal `~` (home not yet known) navigates to the resolved home's parent once known, never
  to `/` by string slicing: Up works from the resolved path.

## Data & persistence touchpoints

None. Listings stay TanStack Query cache entries keyed `rpcKeys.explorer(path)`; the dialog's
`placeholderData` choice does not change the explorer panel's caching.

## Error handling & edge cases

| Condition | Expected behavior |
|-----------|-------------------|
| Folder with 0 / 10 / 800 subfolders | Card size identical; only the listing area's scroll extent changes |
| Slow remote daemon (SSH/relay) | Previous rows stay, dimmed, spinner overlay; no layout shift |
| Navigation while a load is in flight | Latest request wins (query key); stale rows inert |
| Typed path is a file | "That's a file, not a folder."; Open disabled |
| Typed path with `~` | Daemon expands; field shows the resolved path afterwards |
| Small window (height < 560 px / 0.8) | Card is 80vh; listing area shrinks and scrolls; header/footer stay visible |
| Very long path | Path field scrolls horizontally inside its box; never widens the card |
| Long folder names | Ellipsized (existing `.name` rule) |
| Workspace changes elsewhere while open | Browsed path kept (seed only on open) |

## Dependencies on other specs

- `ui-components.md`: the Dialog primitive's card is a flex column with a non-shrinking header and
  footer; this spec relies on `.body { flex: 1; min-height: 0 }`.
- `workspace-ui.md`: `openWorkspace(path, homeDir)` is unchanged.

## Acceptance criteria

- [x] Browsing between an empty folder, a 10-item folder and an 800-item folder leaves the card's
      bounding box identical (same x, y, width, height), checked in a real browser against a daemon.
- [x] The path row and footer buttons stay at the same screen coordinates through every navigation
      and through opening/closing the New-folder editor.
- [x] During a slow load (throttled or remote daemon), the previous listing stays visible with a
      spinner over it; no "Loading…" swap.
- [x] A typed missing path shows "This folder doesn't exist." in the listing area and disables Open;
      a typed file path shows "That's a file, not a folder."
- [x] `~` typed and Enter shows the resolved home path in the field after the load.
- [x] Opening the dialog, browsing, and switching the active workspace in the background does not
      reset the browsed path.
- [ ] Same behaviour in the desktop app.

## TODO(verify)

- [x] Whether `useExplorer` is shared with the explorer panel in a way that makes per-call
      `placeholderData` awkward; if so, the dialog uses its own query hook over
      `fetchExplorerListing`. **Resolved:** no own hook needed. `useExplorer(path, { enabled,
      keepPrevious })` takes the option per call, `placeholderData` is per observer, so the explorer
      panel's queries are unaffected; the query also sets `retry: false`.
- [x] Exact shape of a file result from `fetchExplorerListing` (to detect the "file" state). **Resolved:** the daemon returns `{ok:true, kind:"text"|"binary", resolvedPath, content/metadata}` with no `entries`; `fetchExplorerListing` currently maps that to an empty listing (indistinguishable from an empty folder), so the dialog's own query must carry `kind` (task-002) -> `PickerListing.kind: "file"`. Errors are `Error(code)` with code `not_found` / `unreadable` / `unsupported` / `empty_path`.

## Live check (2026-12-14)

Dev daemon + web client in a headless WebKit browser. Card bounding box was 640 × 560 at (430, 195) for an
empty folder, 10 folders, 800 folders, a file path, a missing path and `~`; the path input (479, 257) and the
footer buttons (843/921, 712) never moved, with or without the New-folder editor. With the daemon paused
(`SIGSTOP`) the previous 800 rows stayed, dimmed, under a centred spinner and Open was disabled. **Not checked:**
the desktop app (Tauri window).
