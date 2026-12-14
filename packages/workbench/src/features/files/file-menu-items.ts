/**
 * Which items the explorer's context menu shows, as pure data. `FileContextMenu.tsx` renders the
 * groups in order (a separator between groups) and maps each id to its handler.
 */

export type FileMenuItemId =
  | "open"
  | "openMolviewer"
  | "openAsText"
  | "newFile"
  | "newFolder"
  | "cut"
  | "copy"
  | "paste"
  | "copyAbsolutePath"
  | "copyRelativePath"
  | "copyDirPath"
  | "copyDirRelativePath"
  | "copyPaths"
  | "download"
  | "rename"
  | "delete";

export interface FileMenuInput {
  /** Empty-space (or root row) menu. */
  background: boolean;
  /** The right-clicked row is a directory. */
  isDirectory: boolean;
  /** Rows in the selection the menu acts on (1 for a single row). */
  selectionCount: number;
  clipboardFilled: boolean;
  /** Daemon advertises `fileCopy`: Copy is hidden without it. */
  fileCopy: boolean;
  molviewerEnabled: boolean;
  isMolecule: boolean;
}

/** Item groups in display order; empty groups are omitted. */
export function fileMenuGroups(input: FileMenuInput): FileMenuItemId[][] {
  const { background, isDirectory, selectionCount, clipboardFilled, fileCopy } = input;
  const clipboard: FileMenuItemId[] = ["cut"];
  if (fileCopy) clipboard.push("copy");
  if (clipboardFilled && (background || isDirectory)) clipboard.push("paste");

  if (background) {
    const groups: FileMenuItemId[][] = [["newFile", "newFolder"]];
    if (clipboardFilled) groups.push(["paste"]);
    groups.push(["copyDirPath", "copyDirRelativePath"]);
    return groups;
  }
  if (selectionCount > 1) {
    return [clipboard, ["copyPaths"], ["delete"]];
  }
  const groups: FileMenuItemId[][] = [];
  if (!isDirectory) {
    const open: FileMenuItemId[] = ["open"];
    if (input.molviewerEnabled) open.push("openMolviewer");
    if (input.molviewerEnabled && input.isMolecule) open.push("openAsText");
    groups.push(open);
  } else {
    groups.push(["newFile", "newFolder"]);
  }
  groups.push(clipboard, ["copyAbsolutePath", "copyRelativePath"]);
  if (!isDirectory) groups.push(["download"]);
  groups.push(["rename", "delete"]);
  return groups;
}
