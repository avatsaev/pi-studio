/**
 * FileExplorer — right-sidebar Files tab, tree view (POC `loadFiles`/`renderRightPanel`,
 * chat.html ~line 1014-1053, POC_TO_APP_PLAN_UI.md §4.7 — superseded the original breadcrumb-
 * style single-directory browser with a lazy-loading tree). Each expanded directory fetches its
 * own listing (`useExplorerTree`, one `file_explorer_request` per expanded path); `file-tree.ts`
 * flattens root + expansion set + per-path listings into the ordered row list rendered here
 * through `@tanstack/react-virtual` (same virtualizer pattern as `Timeline.tsx`). The workspace
 * root is the tree's own first row: a collapsible directory row naming the cwd, styled as a
 * heading, not draggable, and wired to the *background* context-menu variant (New File/New
 * Folder/Copy path — never Rename/Delete, which make no sense for the workspace root). It also
 * carries no git tint or dot-ghosting, both of which would fire on almost every workspace.
 * Directory click toggles expand/collapse in place; file click opens a file tab. Ctrl/Cmd+click
 * toggles a row in the selection and Shift+click selects the visible range (neither opens or
 * toggles anything); the scroll container takes keyboard focus for Ctrl/Cmd+C/X/V/A, Delete,
 * Cmd+Backspace and Escape (`explorer-keys.ts`). Rows are drag sources for an internal
 * move (`runBatch`, `explorer-actions.ts`) — dragging a selected row drags the whole selection
 * (`topmost`), and Alt/Option at drop copies; dropping on a directory (or file, which targets its
 * parent) moves it there. Dragging files in from the OS
 * uploads them into the hovered row's directory (same highlight + 700ms auto-expand as an
 * internal move, `resolveUploadTarget` in move-target.ts) or the workspace root when dropped on
 * empty space or the header's "Upload" button; `dataTransfer.types` — `"Files"` vs the internal
 * `application/x-pi-studio-path` MIME — discriminates the two drag kinds before any per-row state
 * is touched, so a stale internal-drag ref can never hijack an OS-file drop into the wrong
 * directory (or vice versa). Each row can be saved back to disk via its "⋮" menu. Downloads ride
 * the binary file-transfer frames (features/file-explorer-transfer.md).
 */

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FocusEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { PiStudioClient } from "@av-pi-studio/client";
import { useQueryClient } from "@tanstack/react-query";
import { Upload, FilePlus, FolderPlus } from "lucide-react";
import { EmptyState, IconButton } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { type UploadSource } from "../../host/types.js";
import { uploadSources } from "./upload-sources.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { useExplorerStore } from "../../stores/explorer-store.js";
import { useTransferActivityStore } from "../../stores/transfer-activity-store.js";
import { useExplorerTree } from "../../hooks/use-explorer-tree.js";
import { useExplorerWatch } from "../../hooks/use-explorer-watch.js";
import { useFileTransfer } from "../../hooks/use-file-transfer.js";
import { useTabStore } from "../../stores/tab-store.js";
import type { FileTabData, MoleculeTabData } from "../../stores/tab-store.js";
import { useUiStore } from "../../stores/ui-store.js";
import { useGitStore } from "../../stores/git-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { dirOf } from "../../lib/paths.js";
import { useHomeDir } from "../../hooks/use-home-dir.js";
import { normalizeCwd } from "../sessions/workspace-grouping.js";
import { resolveUploadTarget } from "./move-target.js";
import { moveEntry } from "./move-entry.js";
import { createBatchPort } from "./batch-port.js";
import { dropTarget } from "./batch-plan.js";
import { isBatchRunning, reconcileMove } from "./batch-ops.js";
import { decodeMovePayload, encodeMovePayload, encodePathRefs } from "./drag-payload.js";
import { deletePaths, paste, transfer, type ExplorerActionContext } from "./explorer-actions.js";
import { explorerKeyAction, isMacPlatform } from "./explorer-keys.js";
import {
  click,
  focusFolder,
  prune,
  selectable,
  selectAll,
  selectedInOrder,
  topmost,
} from "./explorer-selection.js";
import { withClosedDiffs } from "./move-status.js";
import { flattenTree, joinPath, rowKey, type TreeRow } from "./file-tree.js";
import { buildGitStatusLookup, buildIgnoredMatcher } from "./git-status-index.js";
import { ActivityLines } from "./ActivityLines.js";
import { TreeNode } from "./TreeNode.js";
import { ConflictDialog } from "./ConflictDialog.js";
import { FileContextMenu } from "./FileContextMenu.js";
import { createEntry } from "./create-entry.js";
import { openFileTab } from "./open-file-tab.js";
import { EXTERNAL_DRAG_MIME, PATH_REF_MIME } from "../workspace/external-drag.js";
import styles from "./FileExplorer.module.css";

const ROW_HEIGHT_PX = 28;
/** MIME type discriminating an internal row drag from an OS-file drag — `dataTransfer` exposes
 *  the type *list* during `dragover` but not the *value* (protected mode), so this is the only
 *  signal available before drop. */
const MOVE_MIME = "application/x-pi-studio-path";
/** Standard `dataTransfer.types` entry present whenever the OS drag payload includes files —
 *  browsers populate `types` with this during dragenter/dragover but only expose the actual
 *  `dataTransfer.files` list at drop. */
const OS_FILE_TYPE = "Files";
/** Cmd is the command key on Apple systems, Ctrl elsewhere. */
const IS_MAC = typeof navigator !== "undefined" && isMacPlatform(navigator.platform);

export function FileExplorer() {
  const client = useConnectionStore((s) => s.client);
  const rootPath = useExplorerStore((s) => s.rootPath);
  const expanded = useExplorerStore((s) => s.expanded);
  const setRoot = useExplorerStore((s) => s.setRoot);
  const toggle = useExplorerStore((s) => s.toggle);
  const draft = useExplorerStore((s) => s.draft);
  const startDraft = useExplorerStore((s) => s.startDraft);
  const cancelDraft = useExplorerStore((s) => s.cancelDraft);
  const renaming = useExplorerStore((s) => s.renaming);
  const cancelRename = useExplorerStore((s) => s.cancelRename);
  const selection = useExplorerStore((s) => s.selection);
  const focus = useExplorerStore((s) => s.focus);
  const clipboard = useExplorerStore((s) => s.clipboard);
  // The workspace currently in view in the tab strip drives what Files/Changes browse — same
  // authoritative signal every tab creation site uses (§4.7 follow-up: workspace-scoped tabs).
  const activeWorkspaceCwd = useTabStore((s) => s.activeWorkspaceCwd);
  // The daemon's home dir (`server_info.homeDir`), for expanding a `~`/workspace-less cwd below.
  const homeDir = useHomeDir();
  const activeTab = useTabStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  // Live checkout status for the active workspace — `StatusBar` owns the subscription, so this is
  // a pure read; the tree tints rows from it and ghosts ignored ones (no extra RPC).
  const changes = useGitStore((s) => s.changes);
  const ignored = useGitStore((s) => s.ignored);
  const { upload } = useFileTransfer();
  const openFileMenu = useUiStore((s) => s.openFileMenu);
  const queryClient = useQueryClient();
  // Copy (and so Ctrl/Cmd+C, Alt-drag) needs the daemon's `file_copy_request`.
  const fileCopy = useConnectionStore((s) => Boolean(s.serverInfo?.features?.["fileCopy"]));

  const [status, setStatus] = useState<{ text: string; error: boolean } | null>(null);
  // The outcome of a finished transfer joins the one transient status line, then leaves the store.
  const lastResult = useTransferActivityStore((s) => s.lastResult);
  useEffect(() => {
    if (!lastResult) return;
    setStatus({ text: lastResult.text, error: lastResult.error });
    useTransferActivityStore.getState().clearResult(lastResult.seq);
  }, [lastResult]);
  // The row currently highlighted as the drop target.
  const [dropTargetRowPath, setDropTargetRowPath] = useState<string | null>(null);
  // Whether the scroll container has keyboard focus — gates the focused-row outline.
  const [listFocused, setListFocused] = useState(false);
  // Bumped when a batch ends, so the selection is pruned against the refreshed rows.
  const [batchEpoch, setBatchEpoch] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Paths of the rows currently being dragged — `dataTransfer.getData()` returns "" during
  // dragover/dragenter in every browser (only dragstart/drop can read it), so target validation
  // needs the source paths held in a ref instead.
  const dragSourceRef = useRef<string[] | null>(null);
  // Pending "expand this collapsed directory after 700ms of hover" timer, mid-drag.
  const autoExpandRef = useRef<{ path: string; timer: number } | null>(null);

  // The path of the file/molecule tab currently in view, for the active-row highlight (item 6) —
  // null for chat/terminal/diff tabs, or when nothing's active.
  const activeFilePath =
    activeTab?.kind === "file" || activeTab?.kind === "molecule"
      ? (activeTab.data as FileTabData | MoleculeTabData).path
      : null;

  // Re-root whenever the active workspace changes, and seed it once on first connect.
  // `lastSeededCwd` distinguishes "the active workspace changed" from a re-render — only the
  // former reseeds (and restores that workspace's remembered `expanded` set, see explorer-store).
  // A `~` target is left unseeded until `homeDir` arrives with the handshake: rooting the tree at
  // a literal "~" would key `expandedByRoot`/git-status lookups on a path no other consumer uses.
  const lastSeededCwd = useRef<string | null>(null);
  useEffect(() => {
    if (!client) return;
    const target = normalizeCwd(activeWorkspaceCwd || "~", homeDir);
    if (target.startsWith("~")) return;
    if (lastSeededCwd.current === target) return;
    lastSeededCwd.current = target;
    setRoot(target);
  }, [client, activeWorkspaceCwd, homeDir, setRoot]);

  const tree = useExplorerTree(expanded);
  useExplorerWatch(expanded);
  const rows = useMemo(
    () => flattenTree(rootPath, expanded, tree, draft, renaming),
    [rootPath, expanded, tree, draft, renaming],
  );
  // The root row (always `rows[0]`, see `flattenTree`) is pinned above the scroller; the
  // virtualized list holds everything after it.
  const rootRow = rows[0];
  const listRows = useMemo(() => rows.slice(1), [rows]);
  // Where the root row's "New File"/"New Folder" buttons create their entry: the focused row's
  // folder (a directory itself, a file's parent) — falls back to `rootPath`. The empty-space
  // context menu deliberately does NOT use this — it always targets `rootPath` (right-clicking
  // below the last row means "here, at the root", regardless of what's still focused above).
  const createTargetDir = focusFolder(focus, rows, rootPath);
  const cutPaths = useMemo(
    () => (clipboard?.mode === "cut" ? new Set(clipboard.paths) : null),
    [clipboard],
  );

  // Selection follows the listings: rows that vanished (deleted, moved away, collapsed) leave it.
  // Skipped while a batch runs or a row is being renamed (its row is momentarily an editor) —
  // `batchEpoch` re-runs it once the batch is over and its listings are refreshed.
  useEffect(() => {
    if (isBatchRunning() || renaming) return;
    const { selection: current, anchor, focus: focused } = useExplorerStore.getState();
    const state = { selection: current, anchor, focus: focused };
    const next = prune(state, rows);
    if (next !== state) useExplorerStore.getState().applySelection(next);
  }, [rows, renaming, batchEpoch]);

  // The clipboard holds paths on one daemon: it does not outlive the connection.
  useEffect(() => {
    if (!client) useExplorerStore.getState().setClipboard(null);
  }, [client]);

  const gitStatusOf = useMemo(() => buildGitStatusLookup(rootPath, changes), [rootPath, changes]);
  const isIgnored = useMemo(() => buildIgnoredMatcher(rootPath, ignored), [rootPath, ignored]);

  const virtualizer = useVirtualizer({
    count: listRows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 12,
    getItemKey: (index) => {
      const row = listRows[index];
      return row ? rowKey(row) : index;
    },
  });

  function handleOpenFile(path: string) {
    openFileTab(path, activeWorkspaceCwd || "~");
  }

  /**
   * A row carries up to three payloads and *where* it is dropped picks the meaning: another row is a
   * move (`MOVE_MIME`, handled here), a pane body is an open (`EXTERNAL_DRAG_MIME.path`, handled by
   * `use-external-pane-drop.ts`), the composer is a relative-path insert (`PATH_REF_MIME`, files and
   * folders alike). A directory offers no open payload — there is no directory tab — so dragging one
   * over a pane previews nothing rather than previewing a split that would be refused.
   *
   * `effectAllowed` must cover every outcome: this tree sets `dropEffect = "move"` for its own rows,
   * a pane sets `"copy"`, and so does the composer, and a `dropEffect` outside `effectAllowed` is a
   * rejected drop — hence `copyMove` for folders too.
   *
   * A drag of several rows carries all of them: `MOVE_MIME` is a JSON array, `PATH_REF_MIME` the
   * newline-joined paths, and the open payload only exists for a single file.
   */
  function handleDragStartRow(path: string, e: DragEvent) {
    // A selected row drags the whole selection; an unselected one selects itself and drags alone.
    const store = useExplorerStore.getState();
    let paths: string[];
    if (store.selection.has(path)) {
      paths = topmost(selectedInOrder(store, rows));
    } else {
      store.applySelection({ selection: new Set([path]), anchor: path, focus: path });
      paths = [path];
    }
    const directories = new Set(rows.filter((r) => r.kind === "directory").map((r) => r.path));
    const entries = paths.map((p) => ({ path: p, isDirectory: directories.has(p) }));
    e.dataTransfer.setData(MOVE_MIME, encodeMovePayload(paths));
    const [only] = entries;
    if (only && entries.length === 1 && !only.isDirectory) {
      e.dataTransfer.setData(EXTERNAL_DRAG_MIME.path, only.path);
    }
    e.dataTransfer.setData(PATH_REF_MIME, encodePathRefs(entries));
    e.dataTransfer.effectAllowed = "copyMove";
    dragSourceRef.current = paths;
  }

  function actionContext(c: PiStudioClient): ExplorerActionContext {
    return {
      client: c,
      queryClient,
      workspaceCwd: activeWorkspaceCwd,
      setStatus: (text, error) => setStatus({ text, error }),
      afterBatch: () => setBatchEpoch((n) => n + 1),
    };
  }

  function handleRowClick(row: TreeRow, e: MouseEvent) {
    if (row.kind !== "file" && row.kind !== "directory") return;
    const mods = { toggle: IS_MAC ? e.metaKey : e.ctrlKey, shift: e.shiftKey };
    const modified = mods.toggle || mods.shift;
    if (modified && !selectable(row)) return;
    const store = useExplorerStore.getState();
    store.applySelection(
      click(
        { selection: store.selection, anchor: store.anchor, focus: store.focus },
        row,
        mods,
        rows,
      ),
    );
    scrollRef.current?.focus({ preventScroll: true });
    if (modified) return;
    if (row.kind === "directory") toggle(row.path);
    else handleOpenFile(row.path);
  }

  function handleKeyDown(e: KeyboardEvent) {
    const target = e.target;
    // Inline editors (new / rename) and open dialogs keep their own keys.
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
    const action = explorerKeyAction(e, IS_MAC);
    if (!action || !client) return;

    const store = useExplorerStore.getState();
    const state = { selection: store.selection, anchor: store.anchor, focus: store.focus };
    const paths = topmost(selectedInOrder(state, rows));
    switch (action) {
      case "selectAll":
        e.preventDefault();
        store.applySelection(selectAll(state, rows));
        return;
      case "copy":
      case "cut":
        if (paths.length === 0 || (action === "copy" && !fileCopy)) return;
        e.preventDefault();
        store.setClipboard({ mode: action, paths });
        return;
      case "paste":
        if (!store.clipboard) return;
        e.preventDefault();
        void paste(actionContext(client), focusFolder(store.focus, rows, rootPath));
        return;
      case "delete":
        if (paths.length === 0) return;
        e.preventDefault();
        void deletePaths(actionContext(client), paths, rows);
        return;
      case "escape":
        if (state.selection.size > 0) {
          store.applySelection({ selection: new Set(), anchor: null, focus: state.focus });
        } else if (store.clipboard?.mode === "cut") {
          store.setClipboard(null);
        } else {
          return;
        }
        // Consumed here: the window-level Escape (toast dismissal) must not also fire.
        e.stopPropagation();
        return;
    }
  }

  function handleListBlur(e: FocusEvent) {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setListFocused(false);
  }

  function handleDragEndRow() {
    dragSourceRef.current = null;
  }

  function clearDropState() {
    setDropTargetRowPath(null);
    if (autoExpandRef.current) {
      clearTimeout(autoExpandRef.current.timer);
      autoExpandRef.current = null;
    }
  }

  function scheduleAutoExpand(row: { kind: string; path: string; expanded?: boolean }) {
    if (autoExpandRef.current?.path === row.path) return;
    if (autoExpandRef.current) clearTimeout(autoExpandRef.current.timer);
    autoExpandRef.current = null;
    if (row.kind !== "directory" || row.expanded) return;
    const timer = window.setTimeout(() => toggle(row.path), 700);
    autoExpandRef.current = { path: row.path, timer };
  }

  /** Issue the move, then reconcile caches, tree state, and tabs — shared by drag-move and
   *  rename (task-002: extracted before rename, its second caller, exists so the two can never
   *  drift). The daemon's echoed `destination` is authoritative from here on: after the
   *  trimmed-basename fix it may legitimately differ from what was requested, and repathing or
   *  reopening the client-computed path instead would target a path that no longer exists. */
  async function applyMove(
    source: string,
    requestedDestination: string,
  ): Promise<{ destination: string; closedDiffs: number }> {
    if (!client) throw new Error("Not connected.");
    const destination = await moveEntry(client, source, requestedDestination);
    const { closedDiffs } = await reconcileMove(
      source,
      destination,
      createBatchPort(queryClient, activeWorkspaceCwd),
      true,
    );
    return { destination, closedDiffs };
  }

  async function submitDraft(parentPath: string, name: string) {
    const kind = draft?.kind ?? "file";
    cancelDraft();
    if (!client) return;
    try {
      const created = await createEntry(client, parentPath, name, kind);
      await queryClient.invalidateQueries({ queryKey: rpcKeys.explorer(parentPath) });
      setStatus({ text: `Created ${created}`, error: false });
      if (kind === "file") handleOpenFile(created);
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : "Failed to create", error: true });
    }
  }

  async function submitRename(path: string, newName: string) {
    cancelRename();
    if (!client) return;
    // Same-parent move — deliberately NOT `resolveMoveTarget`, which returns `null` for a
    // same-directory destination (correct for drag: dropping a row into its own folder is a
    // no-op; fatal here). All rename legality is decided server-side by `moveEntry`.
    const destination = joinPath(dirOf(path), newName);
    setStatus({ text: `Renaming ${path.split("/").pop()}…`, error: false });
    try {
      const { destination: finalPath, closedDiffs } = await applyMove(path, destination);
      setStatus({
        text: withClosedDiffs(`Renamed to ${finalPath.split("/").pop()}`, closedDiffs),
        error: false,
      });
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : "Failed to rename", error: true });
    }
  }

  /** Upload sources into `dir`. Sources come from the file input, a drop (`File`s) or the host's
   *  picker; the feature reads only their `name`. */
  function uploadFiles(dir: string, files: UploadSource[]) {
    const listing = tree.get(dir)?.listing;
    return uploadSources(dir, files, {
      existing: new Set(listing?.entries.map((e) => e.name) ?? []),
      confirm: (message) => getHost().dialogs.confirm(message),
      upload,
    });
  }

  function handleDrop(e: DragEvent, row?: { kind: string; path: string }) {
    e.preventDefault();
    // `dataTransfer.types` is the one signal fully owned by the browser for the CURRENT drag —
    // it can't go stale the way an app-managed ref could (e.g. a `dragend` that never fired for a
    // prior attempt) — so it alone decides which branch below runs, never `dragSourceRef` first.
    if (e.dataTransfer.types.includes(MOVE_MIME)) {
      const dragged = decodeMovePayload(e.dataTransfer.getData(MOVE_MIME));
      const sources = dragged.length > 0 ? dragged : (dragSourceRef.current ?? []);
      clearDropState();
      const dir = dropTarget(sources, row ?? { kind: "directory", path: rootPath }, rootPath);
      if (!dir || !client) return;
      // Alt/Option at drop copies instead of moving.
      void transfer(actionContext(client), e.altKey && fileCopy ? "copy" : "move", sources, dir);
      return;
    }
    clearDropState();
    if (!e.dataTransfer.types.includes(OS_FILE_TYPE)) return;
    const dir = row ? resolveUploadTarget(row, rootPath) : rootPath;
    if (!dir) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void uploadFiles(dir, files);
  }

  function handleDragOver(e: DragEvent) {
    const isInternalMove = e.dataTransfer.types.includes(MOVE_MIME);
    if (!isInternalMove && !e.dataTransfer.types.includes(OS_FILE_TYPE)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = isInternalMove && !(e.altKey && fileCopy) ? "move" : "copy";
  }

  function pickUploads() {
    const files = getHost().files;
    if (!files.pickUploads) return fileInputRef.current?.click();
    void files.pickUploads().then(
      (sources) => uploadFiles(rootPath, sources),
      (e: unknown) =>
        setStatus({
          text: `Upload failed: ${e instanceof Error ? e.message : "unknown"}`,
          error: true,
        }),
    );
  }

  const targetName = createTargetDir.split("/").pop() || "/";
  const rootActions = (
    <>
      <IconButton
        title={focus ? `New file in ${targetName}` : "New file in workspace root"}
        aria-label="New file"
        disabled={!rootPath}
        onClick={() => startDraft(createTargetDir, "file")}
      >
        <FilePlus size={16} aria-hidden="true" />
      </IconButton>
      <IconButton
        title={focus ? `New folder in ${targetName}` : "New folder in workspace root"}
        aria-label="New folder"
        disabled={!rootPath}
        onClick={() => startDraft(createTargetDir, "directory")}
      >
        <FolderPlus size={16} aria-hidden="true" />
      </IconButton>
      <IconButton
        title="Upload files to the workspace root"
        aria-label="Upload"
        disabled={!rootPath}
        onClick={pickUploads}
      >
        <Upload size={16} aria-hidden="true" />
      </IconButton>
    </>
  );

  /** One tree row inside its drop-target wrapper. `style` places it: absolutely, by the
   *  virtualizer, in the list; none for the pinned root. */
  function renderRow(row: TreeRow, wrapperStyle?: CSSProperties, index?: number) {
    const isRootRow = row.path === rootPath && row.kind === "directory";
    return (
      <div
        key={rowKey(row)}
        data-index={index}
        style={wrapperStyle}
        onDragEnter={(e) => {
          // Gate on `dataTransfer.types`, not just the ref — see `handleDrop`'s comment.
          if (e.dataTransfer.types.includes(MOVE_MIME)) {
            const sources = dragSourceRef.current;
            if (!sources) return;
            const target = dropTarget(sources, row, rootPath);
            setDropTargetRowPath(target ? row.path : null);
            scheduleAutoExpand(row);
            return;
          }
          if (!e.dataTransfer.types.includes(OS_FILE_TYPE)) return;
          const target = resolveUploadTarget(row, rootPath);
          setDropTargetRowPath(target ? row.path : null);
          scheduleAutoExpand(row);
        }}
        onDrop={(e) => {
          e.stopPropagation();
          handleDrop(e, row);
        }}
      >
        <TreeNode
          row={row}
          active={(row.kind === "file" || row.kind === "directory") && row.path === activeFilePath}
          selected={(row.kind === "file" || row.kind === "directory") && selection.has(row.path)}
          focused={
            listFocused && (row.kind === "file" || row.kind === "directory") && row.path === focus
          }
          cut={
            cutPaths !== null &&
            (row.kind === "file" || row.kind === "directory") &&
            cutPaths.has(row.path)
          }
          gitStatus={
            !isRootRow && (row.kind === "file" || row.kind === "directory")
              ? gitStatusOf(row.path)
              : undefined
          }
          hidden={
            !isRootRow &&
            (row.kind === "file" || row.kind === "directory") &&
            (row.name.startsWith(".") || isIgnored(row.path))
          }
          isRoot={isRootRow}
          rootActions={isRootRow ? rootActions : undefined}
          onRowClick={handleRowClick}
          onContextMenu={(path, isDirectory, x, y) => {
            // An unselected row becomes the selection first; a selected one keeps it.
            const store = useExplorerStore.getState();
            if (!isRootRow && !store.selection.has(path)) {
              store.applySelection({
                selection: new Set([path]),
                anchor: path,
                focus: path,
              });
            }
            openFileMenu(path, isDirectory, x, y, isRootRow);
          }}
          onSubmitDraft={(parentPath, name) => void submitDraft(parentPath, name)}
          onCancelDraft={cancelDraft}
          onSubmitRename={(path, name) => void submitRename(path, name)}
          onCancelRename={cancelRename}
          onDragStartRow={handleDragStartRow}
          onDragEndRow={handleDragEndRow}
          dropTarget={
            (row.kind === "file" || row.kind === "directory") && row.path === dropTargetRowPath
          }
        />
      </div>
    );
  }

  if (!client) {
    return <EmptyState>Connect to browse files</EmptyState>;
  }

  return (
    <div
      className={styles.container}
      onDragOver={handleDragOver}
      onDragLeave={(e) => {
        // `dragleave` mirrors `mouseout`, not `mouseleave` — it bubbles and refires on every
        // child-element boundary crossing, including moving between two spans inside the SAME
        // row. Without this guard, every such micro-crossing bubbles here and wipes the
        // just-set highlight a tick after `onDragEnter` set it — the "flashes once, then goes
        // dark" symptom. Only clear when the drag is actually leaving the whole panel, i.e. the
        // element being entered next is outside this container.
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        clearDropState();
      }}
      onDrop={(e) => handleDrop(e)}
    >
      {rootRow && (
        // The pinned row sits outside the focusable list that owns the keyboard (copy, cut, paste,
        // delete, Escape, arrows): a click on it hands focus back to the list. Its action buttons
        // stop their clicks before they get here (`TreeNode` `rootActions`).
        <div
          className={styles.pinnedRoot}
          onClick={() => scrollRef.current?.focus({ preventScroll: true })}
        >
          {renderRow(rootRow)}
        </div>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className={styles.hiddenInput}
        onChange={(e) => {
          void uploadFiles(rootPath, Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />

      <ActivityLines />
      {status && (
        <div className={status.error ? styles.statusError : styles.status}>{status.text}</div>
      )}

      <div
        className={styles.list}
        ref={scrollRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onFocus={() => setListFocused(true)}
        onBlur={handleListBlur}
        onContextMenu={(e) => {
          e.preventDefault();
          openFileMenu(rootPath, true, e.clientX, e.clientY, true);
        }}
      >
        {rows.length === 0 && <EmptyState>No files loaded</EmptyState>}
        <div style={{ position: "relative", height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map((virtualRow) => {
            const row = listRows[virtualRow.index];
            if (!row) return null;
            return renderRow(
              row,
              {
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                height: virtualRow.size,
                transform: `translateY(${virtualRow.start}px)`,
              },
              virtualRow.index,
            );
          })}
        </div>
      </div>

      <FileContextMenu
        rows={rows}
        actions={client ? actionContext(client) : null}
        fileCopy={fileCopy}
      />
      <ConflictDialog />
    </div>
  );
}
