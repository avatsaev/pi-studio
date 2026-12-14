/**
 * Explorer store — the right-sidebar Files tab's tree-expansion state (POC `currentFilePath`
 * global, superseded by a tree view: POC_TO_APP_PLAN_UI.md §4.7 / §3 `stores/explorer-store.ts`).
 * File listing data itself is TanStack Query cache (see `hooks/use-explorer.ts`), NOT store
 * state — this store only tracks *which directories are expanded*, not their contents.
 *
 * `expandedByRoot` remembers each workspace's expanded-path set across workspace-tab switches,
 * keyed by that workspace's resolved root path — restored when `setRoot` is called again with the
 * same root (in-memory only, for the lifetime of the session; not persisted to disk).
 */

import { create } from "zustand";
import { forget, type SelectionState } from "../features/files/explorer-selection.js";

/** The explorer's cut / copy clipboard: absolute daemon-host paths, window-local. */
export interface ExplorerClipboard {
  mode: "cut" | "copy";
  paths: string[];
}

/** `path` rewritten after `from` moved to `to`: `from` itself and anything nested under it. */
function rewritePath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

interface ExplorerStoreState {
  /** The active workspace's resolved cwd — the tree root. Rendered as the tree's own first row,
   * a collapsible directory row with its children at depth 1 (`file-tree.ts`'s `flattenTree`);
   * there is nothing above it to show, since the explorer is workspace-scoped, not a general
   * filesystem browser. */
  rootPath: string;
  /** Absolute paths of directories currently expanded in the tree. Contains `rootPath` unless
   * the user has collapsed the root row itself. */
  expanded: Set<string>;
  /** Session memory of each workspace's `expanded` set, keyed by its resolved root path. Keys
   * are inserted dynamically as workspaces are visited this session, so a `Map` (not `Record`)
   * is the right fit here. */
  expandedByRoot: Map<string, Set<string>>;

  /** Switch the tree root — called when the active workspace changes. Saves the outgoing root's
   * `expanded` set into `expandedByRoot` and restores the incoming root's remembered set. A root
   * never visited this session is seeded expanded; a *remembered* set is restored verbatim, so a
   * deliberately collapsed root stays collapsed across workspace switches. */
  setRoot(path: string): void;
  toggle(path: string): void;
  /** In-progress inline "new file"/"new folder" row in the tree: the directory it will be
   * created in, and which kind. Only one draft at a time. */
  draft: { parentPath: string; kind: "file" | "directory" } | null;
  /** Begin an inline draft under `parentPath`, expanding it so the draft row is visible. */
  startDraft(parentPath: string, kind: "file" | "directory"): void;
  cancelDraft(): void;
  /** Absolute path of the row currently being renamed in place, or null. Only one inline editor
   *  exists at a time, so this and `draft` are never both set. */
  renaming: string | null;
  /** Begin renaming `path`; discards any in-progress create draft. */
  startRename(path: string): void;
  cancelRename(): void;
  /** Selected rows (files and directories, never the root row). Pure rules live in
   * `features/files/explorer-selection.ts`. */
  selection: Set<string>;
  /** Fixed end of a Shift+click range. */
  anchor: string | null;
  /** Last clicked row — "New File"/"New Folder" and keyboard paste target its folder (the
   * directory itself, or the file's parent); `null` falls back to `rootPath`. */
  focus: string | null;
  /** Replace selection, anchor and focus together. */
  applySelection(next: SelectionState): void;
  /** Cut / copy clipboard; kept across workspace switches, cleared by the explorer on disconnect. */
  clipboard: ExplorerClipboard | null;
  setClipboard(clipboard: ExplorerClipboard | null): void;
  /** Expand `path` (no-op when already expanded). */
  expand(path: string): void;
  /** Rewrite tree state after a move: any expanded path equal to `from` or nested under it
   * becomes the same path under `to`, and selection, anchor and focus follow the same rewrite.
   * Also expands `toParent` so the moved item is visible where it landed. The clipboard keeps the
   * original source paths. */
  repathAfterMove(from: string, to: string, toParent: string): void;
  /** After a delete: drop `paths` (and anything under them) from `expanded`, the selection and
   * the clipboard, and reset focus to `focusDir`. */
  forgetDeleted(paths: readonly string[], focusDir: string): void;
}

export const useExplorerStore = create<ExplorerStoreState>()((set) => ({
  rootPath: "",
  expanded: new Set(),
  expandedByRoot: new Map(),
  draft: null,
  renaming: null,
  selection: new Set(),
  anchor: null,
  focus: null,
  clipboard: null,

  setRoot: (path) =>
    set((s) => {
      const expandedByRoot = new Map(s.expandedByRoot);
      if (s.rootPath) expandedByRoot.set(s.rootPath, s.expanded);
      const remembered = expandedByRoot.get(path);
      return {
        rootPath: path,
        expanded: remembered ? new Set(remembered) : new Set([path]),
        expandedByRoot,
        draft: null,
        selection: new Set<string>(),
        anchor: null,
        focus: null,
        renaming: null,
      };
    }),

  toggle: (path) =>
    set((s) => {
      const expanded = new Set(s.expanded);
      if (expanded.has(path)) expanded.delete(path);
      else expanded.add(path);
      const expandedByRoot = new Map(s.expandedByRoot);
      expandedByRoot.set(s.rootPath, expanded);
      return { expanded, expandedByRoot };
    }),

  startDraft: (parentPath, kind) =>
    set((s) => {
      const expanded = new Set(s.expanded);
      expanded.add(parentPath);
      const expandedByRoot = new Map(s.expandedByRoot);
      if (s.rootPath) expandedByRoot.set(s.rootPath, expanded);
      return { draft: { parentPath, kind }, expanded, expandedByRoot, renaming: null };
    }),

  cancelDraft: () => set({ draft: null }),

  startRename: (path) => set({ renaming: path, draft: null }),

  cancelRename: () => set({ renaming: null }),

  applySelection: ({ selection, anchor, focus }) => set({ selection, anchor, focus }),

  setClipboard: (clipboard) => set({ clipboard }),

  expand: (path) =>
    set((s) => {
      if (s.expanded.has(path)) return s;
      const expanded = new Set(s.expanded).add(path);
      const expandedByRoot = new Map(s.expandedByRoot);
      if (s.rootPath) expandedByRoot.set(s.rootPath, expanded);
      return { expanded, expandedByRoot };
    }),

  repathAfterMove: (from, to, toParent) =>
    set((s) => {
      const rewrite = (p: string) => rewritePath(p, from, to);

      const expanded = new Set([...s.expanded].map(rewrite));
      expanded.add(toParent);
      const expandedByRoot = new Map(s.expandedByRoot);
      if (s.rootPath) expandedByRoot.set(s.rootPath, expanded);

      return {
        expanded,
        expandedByRoot,
        selection: new Set([...s.selection].map(rewrite)),
        anchor: s.anchor === null ? null : rewrite(s.anchor),
        focus: s.focus === null ? null : rewrite(s.focus),
        renaming: null,
      };
    }),

  forgetDeleted: (paths, focusDir) =>
    set((s) => {
      const gone = (p: string): boolean => paths.some((d) => p === d || p.startsWith(`${d}/`));
      const expanded = new Set([...s.expanded].filter((p) => !gone(p)));
      const expandedByRoot = new Map(s.expandedByRoot);
      if (s.rootPath) expandedByRoot.set(s.rootPath, expanded);
      const clipboard = s.clipboard
        ? { ...s.clipboard, paths: s.clipboard.paths.filter((p) => !gone(p)) }
        : null;
      return {
        expanded,
        expandedByRoot,
        ...forget(s, paths, focusDir),
        clipboard: clipboard && clipboard.paths.length > 0 ? clipboard : null,
      };
    }),
}));
