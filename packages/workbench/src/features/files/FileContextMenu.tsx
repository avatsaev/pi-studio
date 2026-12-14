/**
 * File row context menu — Radix DropdownMenu anchored at cursor/button coordinates, mirroring
 * `SessionContextMenu.tsx`'s pattern. One component/menu instance (`ui-store.ts`'s
 * `fileMenu.background` flag) with three variants, chosen by `file-menu-items.ts`:
 *  - Row menu, one item: Open / Open in MolViewer / Open as Text (files) or New File / New Folder
 *    (directories), Cut / Copy / Paste (directories, clipboard filled), Copy Absolute / Relative
 *    Path, Download (files), Rename, Delete.
 *  - Row menu, several selected rows: Cut / Copy / Paste (folder target), Copy Paths, Delete N items.
 *  - Empty-space menu (background: true): New File / New Folder / Paste / Copy Current Directory
 *    (Relative) Path.
 * Cut/Copy/Paste/Delete run through `explorer-actions.ts`, the same path the keyboard uses.
 */

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  Atom,
  ExternalLink,
  FilePlus,
  FileText,
  FolderPlus,
  ClipboardPaste,
  Copy,
  Download as DownloadIcon,
  Pencil,
  Scissors,
  Trash2,
} from "lucide-react";
import { MenuCursorTrigger, MenuContent, MenuItem, MenuSeparator } from "@av-pi-studio/ui-library";
import { useUiStore } from "../../stores/ui-store.js";
import { useExplorerStore } from "../../stores/explorer-store.js";
import { isAbortError } from "../../stores/transfer-activity-store.js";
import { useTabStore } from "../../stores/tab-store.js";
import { useFileTransfer } from "../../hooks/use-file-transfer.js";
import { getHost } from "../../host/install.js";
import { dirOf, relativeToRoot } from "../../lib/paths.js";
import { isMoleculeFile } from "./viewer-registry.js";
import { openFileTab, openMoleculeTab, openTextTab } from "./open-file-tab.js";
import { deletePaths, paste, type ExplorerActionContext } from "./explorer-actions.js";
import { selectedInOrder, topmost } from "./explorer-selection.js";
import { fileMenuGroups, type FileMenuItemId } from "./file-menu-items.js";
import type { TreeRow } from "./file-tree.js";
import { useViewerSettingsStore } from "../../viewer-plugins/viewer-settings-store.js";

export interface FileContextMenuProps {
  /** Visible rows, to resolve the selection in display order. */
  rows: readonly TreeRow[];
  /** Context for batch actions; null while disconnected. */
  actions: ExplorerActionContext | null;
  /** The daemon advertises `file_copy_request`. */
  fileCopy: boolean;
}

export function FileContextMenu({ rows, actions, fileCopy }: FileContextMenuProps) {
  const menu = useUiStore((s) => s.fileMenu);
  const closeFileMenu = useUiStore((s) => s.closeFileMenu);
  const startDraft = useExplorerStore((s) => s.startDraft);
  const startRename = useExplorerStore((s) => s.startRename);
  const rootPath = useExplorerStore((s) => s.rootPath);
  const activeWorkspaceCwd = useTabStore((s) => s.activeWorkspaceCwd);
  const molviewerEnabled = useViewerSettingsStore((s) => s.isViewerEnabled("molviewer"));
  const { saveToDisk } = useFileTransfer();
  const selection = useExplorerStore((s) => s.selection);
  const clipboard = useExplorerStore((s) => s.clipboard);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(menu !== null);
  }, [menu]);

  if (!menu) return null;

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) closeFileMenu();
  }

  function openFile() {
    if (!menu) return;
    closeFileMenu();
    openFileTab(menu.path, activeWorkspaceCwd || "~");
  }

  function openInMolviewer() {
    if (!menu) return;
    closeFileMenu();
    openMoleculeTab(menu.path, activeWorkspaceCwd || "~");
  }

  function openAsText() {
    if (!menu) return;
    closeFileMenu();
    openTextTab(menu.path, activeWorkspaceCwd || "~");
  }

  async function copyAbsolutePath() {
    if (!menu) return;
    closeFileMenu();
    try {
      await getHost().clipboard.writeText(menu.path);
    } catch {
      await getHost().dialogs.alert("Failed to copy to clipboard.");
    }
  }

  async function copyRelativePath() {
    if (!menu) return;
    closeFileMenu();
    try {
      await getHost().clipboard.writeText(relativeToRoot(menu.path, rootPath) || "/");
    } catch {
      await getHost().dialogs.alert("Failed to copy to clipboard.");
    }
  }

  async function download() {
    if (!menu) return;
    closeFileMenu();
    try {
      await saveToDisk(menu.path);
    } catch (err) {
      if (isAbortError(err)) return;
      await getHost().dialogs.alert(
        `Failed to download: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  /** What Cut / Copy / Copy Paths / Delete act on: the selection when the row is in it. */
  function targetPaths(): string[] {
    if (!menu) return [];
    if (!selection.has(menu.path)) return [menu.path];
    const state = { selection, anchor: null, focus: null };
    return topmost(selectedInOrder(state, rows));
  }

  function setClipboard(mode: "cut" | "copy") {
    closeFileMenu();
    useExplorerStore.getState().setClipboard({ mode, paths: targetPaths() });
  }

  function pasteHere() {
    if (!menu) return;
    closeFileMenu();
    if (actions) void paste(actions, menu.path);
  }

  async function copyPaths() {
    closeFileMenu();
    try {
      await getHost().clipboard.writeText(targetPaths().join("\n"));
    } catch {
      await getHost().dialogs.alert("Failed to copy to clipboard.");
    }
  }

  async function remove() {
    closeFileMenu();
    if (!actions) {
      await getHost().dialogs.alert("Not connected — cannot delete remotely.");
      return;
    }
    await deletePaths(actions, targetPaths(), rows);
  }

  function startNew(kind: "file" | "directory") {
    if (!menu) return;
    const parent = menu.isDirectory ? menu.path : dirOf(menu.path);
    closeFileMenu();
    startDraft(parent, kind);
  }

  function rename() {
    if (!menu) return;
    closeFileMenu();
    startRename(menu.path);
  }

  const selectedCount = selectedInOrder({ selection, anchor: null, focus: null }, rows).length;
  const groups = fileMenuGroups({
    background: menu.background === true,
    isDirectory: menu.isDirectory,
    selectionCount: selection.has(menu.path) ? selectedCount : 1,
    clipboardFilled: clipboard !== null,
    fileCopy,
    molviewerEnabled,
    isMolecule: isMoleculeFile(menu.path),
  });
  const deleteCount = targetPaths().length;
  const items: Record<FileMenuItemId, ReactNode> = {
    open: (
      <MenuItem key="open" onSelect={openFile}>
        <ExternalLink size={13} />
        Open
      </MenuItem>
    ),
    openMolviewer: (
      <MenuItem key="openMolviewer" onSelect={openInMolviewer}>
        <Atom size={13} />
        Open in MolViewer
      </MenuItem>
    ),
    openAsText: (
      <MenuItem key="openAsText" onSelect={openAsText}>
        <FileText size={13} />
        Open as Text
      </MenuItem>
    ),
    newFile: (
      <MenuItem key="newFile" onSelect={() => startNew("file")}>
        <FilePlus size={13} />
        New File
      </MenuItem>
    ),
    newFolder: (
      <MenuItem key="newFolder" onSelect={() => startNew("directory")}>
        <FolderPlus size={13} />
        New Folder
      </MenuItem>
    ),
    cut: (
      <MenuItem key="cut" onSelect={() => setClipboard("cut")}>
        <Scissors size={13} />
        Cut
      </MenuItem>
    ),
    copy: (
      <MenuItem key="copy" onSelect={() => setClipboard("copy")}>
        <Copy size={13} />
        Copy
      </MenuItem>
    ),
    paste: (
      <MenuItem key="paste" onSelect={pasteHere}>
        <ClipboardPaste size={13} />
        Paste
      </MenuItem>
    ),
    copyAbsolutePath: (
      <MenuItem key="copyAbsolutePath" onSelect={copyAbsolutePath}>
        <Copy size={13} />
        Copy Absolute Path
      </MenuItem>
    ),
    copyRelativePath: (
      <MenuItem key="copyRelativePath" onSelect={copyRelativePath}>
        <Copy size={13} />
        Copy Relative Path
      </MenuItem>
    ),
    copyDirPath: (
      <MenuItem key="copyDirPath" onSelect={copyAbsolutePath}>
        <Copy size={13} />
        Copy Current Directory Path
      </MenuItem>
    ),
    copyDirRelativePath: (
      <MenuItem key="copyDirRelativePath" onSelect={copyRelativePath}>
        <Copy size={13} />
        Copy Current Directory Relative Path
      </MenuItem>
    ),
    copyPaths: (
      <MenuItem key="copyPaths" onSelect={copyPaths}>
        <Copy size={13} />
        Copy Paths
      </MenuItem>
    ),
    download: (
      <MenuItem key="download" onSelect={download}>
        <DownloadIcon size={13} />
        Download
      </MenuItem>
    ),
    rename: (
      <MenuItem key="rename" onSelect={rename}>
        <Pencil size={13} />
        Rename
      </MenuItem>
    ),
    delete: (
      <MenuItem key="delete" danger onSelect={remove}>
        <Trash2 size={13} />
        {deleteCount > 1 ? `Delete ${deleteCount} items` : "Delete"}
      </MenuItem>
    ),
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={handleOpenChange} modal={false}>
      <DropdownMenu.Trigger asChild>
        <MenuCursorTrigger ref={triggerRef} x={menu.x} y={menu.y} />
      </DropdownMenu.Trigger>
      <MenuContent minWidth={140}>
        {groups.map((group, i) => (
          <Fragment key={group.join()}>
            {i > 0 && <MenuSeparator />}
            {group.map((id) => items[id])}
          </Fragment>
        ))}
      </MenuContent>
    </DropdownMenu.Root>
  );
}
