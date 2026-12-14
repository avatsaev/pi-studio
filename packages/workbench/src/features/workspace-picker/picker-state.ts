/**
 * Pure decisions for the Open Workspace dialog's listing area (features/open-workspace-dialog.md
 * § States inside the listing area). The component renders whatever this module decides.
 */

export type ListingState =
  | "loading-first"
  | "loading-next"
  | "empty"
  | "list"
  | "not_found"
  | "unreadable"
  | "file"
  | "error";

/** What the dialog's query resolves to. `kind: "file"` is a `file_explorer_request` preview result
 * (daemon `kind: "text" | "binary"`): a path that names a file, not a folder. */
export interface PickerListing {
  kind: "directory" | "file";
  /** Subfolders only; files are not shown in the picker. */
  directories: readonly unknown[];
}

export interface ListingStateInput {
  isFetching: boolean;
  isPlaceholderData: boolean;
  data: PickerListing | undefined;
  error: Error | null;
}

const PERMISSION_CODES: ReadonlySet<string> = new Set([
  "unreadable",
  "permission",
  "EACCES",
  "EPERM",
]);

export function listingState(input: ListingStateInput): ListingState {
  const { isFetching, isPlaceholderData, data, error } = input;
  if (isFetching && isPlaceholderData && data) return "loading-next";
  if (error) {
    if (error.message === "not_found") return "not_found";
    if (PERMISSION_CODES.has(error.message)) return "unreadable";
    return "error";
  }
  if (!data) return "loading-first";
  if (data.kind === "file") return "file";
  return data.directories.length === 0 ? "empty" : "list";
}

/** Copy shown centred in the listing area; `null` for states with no message. */
export function stateMessage(state: ListingState): string | null {
  switch (state) {
    case "empty":
      return "No subfolders";
    case "not_found":
      return "This folder doesn't exist.";
    case "unreadable":
      return "Pi Studio can't read this folder.";
    case "file":
      return "That's a file, not a folder.";
    case "error":
      return "Couldn't load this folder.";
    default:
      return null;
  }
}

/** Daemon code shown in muted text under the message; only for the generic `error` state. */
export function stateDetail(state: ListingState, code: string | undefined): string | null {
  return state === "error" && code ? code : null;
}

/** While a next listing loads, the dimmed rows are from another folder: not safe to open there. */
export function canOpen(state: ListingState): boolean {
  return state === "list" || state === "empty";
}

export function canCreateFolder(state: ListingState): boolean {
  return canOpen(state);
}

/** Parent of an absolute resolved path (no string guessing on `~`); `/` stays `/`. */
export function parentPath(resolvedPath: string): string {
  const trimmed = resolvedPath.replace(/[\\/]+$/, "");
  const index = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (index < 0) return resolvedPath;
  if (index === 0) return "/";
  const parent = trimmed.slice(0, index);
  return /^[A-Za-z]:$/.test(parent) ? `${parent}\\` : parent;
}

/** Child of an absolute resolved folder path, using the separator the path already uses. */
export function joinPath(base: string, name: string): string {
  const sep = base.includes("\\") && !base.includes("/") ? "\\" : "/";
  return base.endsWith(sep) ? `${base}${name}` : `${base}${sep}${name}`;
}
