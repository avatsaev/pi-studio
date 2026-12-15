/**
 * TreeNode — one row of the Files tab tree view (POC_TO_APP_PLAN_UI.md §4.7 tree-view follow-up).
 * Presentational only: `FileExplorer.tsx` computes the flattened `TreeRow[]` (`file-tree.ts`) and
 * hands each one here as a fixed-height virtualized row. A directory row toggles expansion; a
 * file row opens a tab; both show the "⋮" action button feeding the shared `FileContextMenu`.
 */

import { ChevronRight, Folder, File as FileIcon, MoreVertical } from "lucide-react";
import { clsx } from "clsx";
import type { TreeRow } from "./file-tree.js";
import type { GitRowStatus } from "./git-status-index.js";
import type { DragEvent, MouseEvent, ReactNode } from "react";
import { IconButton } from "@av-pi-studio/ui-library";
import { TreeDraftRow } from "./TreeDraftRow.js";
import { TreeRenameRow } from "./TreeRenameRow.js";
import styles from "./FileExplorer.module.css";

export interface TreeNodeProps {
  row: TreeRow;
  /** True when this row's path is the active tab's file (`FileExplorer.tsx`'s `activeFilePath`) —
   * highlighted like the sidebar's active session row. */
  active?: boolean;
  /** True when this row's path is in the explorer selection (`explorer-store.ts`'s `selection`). */
  selected?: boolean;
  /** True for the last-clicked row (`explorer-store.ts`'s `focus`) while the explorer has keyboard
   * focus — drawn as an outline, apart from the selection highlight. */
  focused?: boolean;
  /** True while the row sits on a cut clipboard (`explorer-store.ts`'s `clipboard`): dimmed. */
  cut?: boolean;
  /** True while an internal drag would land in this row (`FileExplorer.tsx`'s hovered target). */
  dropTarget?: boolean;
  /** Git status of this row's path (`git-status-index.ts`) — tints the icon + label, with
   * directories inheriting the status of anything changed beneath them. Undefined when clean,
   * ignored, or outside a repo. */
  gitStatus?: GitRowStatus;
  /** True when the entry wouldn't show in a plain listing — a dotfile, or gitignored
   * (`FileExplorer.tsx` computes both). Ghosts the row so it reads as present-but-not-normally-
   * visible; still fully interactive, and full opacity on hover/active/selected. */
  hidden?: boolean;
  /** True for the tree's own root row (the workspace cwd). Styled as a heading and NOT draggable:
   * every legal drop target lives inside it, so a root drag could only ever be refused. */
  isRoot?: boolean;
  /** Always-visible actions on the root row (`FileExplorer.tsx`: New file / New folder / Upload);
   * they replace the hover-revealed "⋮", which the root's context menu (right-click) still covers. */
  rootActions?: ReactNode;
  /** Any click on a file/directory row, with its modifier keys (`FileExplorer.tsx` decides between
   * selecting, opening and expanding). */
  onRowClick(row: TreeRow, e: MouseEvent): void;
  onContextMenu(path: string, isDirectory: boolean, x: number, y: number): void;
  onSubmitDraft(parentPath: string, name: string): void;
  onCancelDraft(): void;
  onSubmitRename(path: string, name: string): void;
  onCancelRename(): void;
  onDragStartRow(path: string, e: DragEvent): void;
  onDragEndRow(): void;
}

const INDENT_PX = 14;

/** Same colour convention as the Changes tab's A/M/D badges (`ChangesPanel.module.css`). */
const GIT_STATUS_CLASS: Record<GitRowStatus, string | undefined> = {
  added: styles.gitAdded,
  modified: styles.gitModified,
  deleted: styles.gitDeleted,
};

export function TreeNode({
  row,
  active,
  selected,
  focused,
  cut,
  dropTarget,
  gitStatus,
  hidden,
  isRoot,
  rootActions,
  onRowClick,
  onContextMenu,
  onSubmitDraft,
  onCancelDraft,
  onSubmitRename,
  onCancelRename,
  onDragStartRow,
  onDragEndRow,
}: TreeNodeProps) {
  const indent = { paddingLeft: 8 + row.depth * INDENT_PX };

  if (row.kind === "loading") {
    return (
      <div className={styles.statusRow} style={indent}>
        Loading…
      </div>
    );
  }
  if (row.kind === "error") {
    return (
      <div className={clsx(styles.statusRow, styles.statusRowError)} style={indent}>
        {row.message ?? "failed to load"}
      </div>
    );
  }
  if (row.kind === "draft") {
    return (
      <TreeDraftRow
        draftKind={row.draftKind}
        indentStyle={indent}
        onSubmit={(name) => onSubmitDraft(row.parentPath, name)}
        onCancel={onCancelDraft}
      />
    );
  }
  if (row.kind === "rename") {
    return (
      <TreeRenameRow
        name={row.name}
        isDirectory={row.isDirectory}
        indentStyle={indent}
        onSubmit={(name) => onSubmitRename(row.path, name)}
        onCancel={onCancelRename}
      />
    );
  }

  const isDirectory = row.kind === "directory";
  return (
    <div
      className={clsx(
        styles.item,
        isRoot && styles.rootItem,
        active && styles.active,
        selected && styles.selected,
        focused && styles.focused,
        cut && styles.cut,
        dropTarget && styles.dropTarget,
        gitStatus && GIT_STATUS_CLASS[gitStatus],
        hidden && styles.hiddenEntry,
      )}
      style={indent}
      title={row.path}
      draggable={!isRoot}
      onDragStart={(e) => onDragStartRow(row.path, e)}
      onDragEnd={onDragEndRow}
      onClick={(e) => onRowClick(row, e)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(row.path, isDirectory, e.clientX, e.clientY);
      }}
    >
      <span className={styles.chevronSlot}>
        {isDirectory && (
          <ChevronRight
            size={14}
            className={clsx(styles.chevron, row.expanded && styles.chevronOpen)}
          />
        )}
      </span>
      <span className={styles.icon}>
        {isDirectory ? <Folder size={16} /> : <FileIcon size={16} />}
      </span>
      <span className={isDirectory ? styles.dirName : styles.name}>{row.name}</span>
      {isRoot && rootActions ? (
        <span className={styles.rootActions} onClick={(e) => e.stopPropagation()}>
          {rootActions}
        </span>
      ) : (
        <IconButton
          className={styles.rowAction}
          title="Actions"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onContextMenu(row.path, isDirectory, rect.left, rect.bottom);
          }}
        >
          <MoreVertical size={14} />
        </IconButton>
      )}
    </div>
  );
}
