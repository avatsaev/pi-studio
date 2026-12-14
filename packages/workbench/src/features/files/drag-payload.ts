/**
 * Pure encode / decode of the explorer's multi-row drag payloads (swe/features/
 * file-explorer-multi-select.md § Drag and drop). `dataTransfer` strings only: `FileExplorer.tsx`
 * writes them at `dragstart` and reads them back at `drop`.
 */

import { encodePathRef } from "../workspace/external-drag.js";

/** `MOVE_MIME` value: the dragged paths as a JSON array. */
export function encodeMovePayload(paths: readonly string[]): string {
  return JSON.stringify(paths);
}

/** The paths in a `MOVE_MIME` value; an empty list when the value is not a JSON array of strings. */
export function decodeMovePayload(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((p): p is string => typeof p === "string" && p !== "");
  } catch {
    return [];
  }
}

/** `PATH_REF_MIME` value: every dragged path, folders with a trailing `/`, newline-joined. */
export function encodePathRefs(entries: readonly { path: string; isDirectory: boolean }[]): string {
  return entries.map((e) => encodePathRef(e.path, e.isDirectory)).join("\n");
}
