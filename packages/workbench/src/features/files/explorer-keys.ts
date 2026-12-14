/**
 * Pure keyboard mapping for the Files tab (swe/features/file-explorer-multi-select.md § Keyboard).
 * `FileExplorer.tsx` calls `explorerKeyAction` from the scroll container's `keydown`; everything
 * that decides which key means what lives here so it is testable without a DOM.
 */

export type ExplorerKeyAction = "copy" | "cut" | "paste" | "selectAll" | "delete" | "escape";

/** The fields of a `KeyboardEvent` the mapping reads. */
export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Whether `navigator.platform` names an Apple system, where Cmd (not Ctrl) is the command key. */
export function isMacPlatform(platform: string): boolean {
  return /^(Mac|iPhone|iPad|iPod)/.test(platform);
}

const MOD_ACTIONS: Readonly<Record<string, ExplorerKeyAction>> = {
  c: "copy",
  x: "cut",
  v: "paste",
  a: "selectAll",
};

/**
 * The action a key press asks for, or `null` for any other key. The command modifier is Cmd on
 * macOS and Ctrl elsewhere; the other one is not accepted, so a terminal-style Ctrl+C on macOS
 * stays untouched. Delete works bare, and Cmd+Backspace is its macOS twin.
 */
export function explorerKeyAction(ev: KeyLike, mac: boolean): ExplorerKeyAction | null {
  if (ev.altKey) return null;
  if (ev.shiftKey) return null;
  if (ev.ctrlKey || ev.metaKey) {
    const mod = mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey;
    if (!mod) return null;
    if (ev.key === "Backspace") return mac ? "delete" : null;
    return MOD_ACTIONS[ev.key.toLowerCase()] ?? null;
  }
  if (ev.key === "Delete") return "delete";
  return ev.key === "Escape" ? "escape" : null;
}
