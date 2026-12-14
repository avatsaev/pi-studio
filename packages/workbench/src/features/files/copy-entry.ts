/**
 * Shared `file_copy_request` caller — one place for the wire call and the server error-code →
 * user-facing message mapping, structured like its sibling `move-entry.ts`.
 */

import type { PiStudioClient } from "@av-pi-studio/client";

const ERROR_MESSAGES: Record<string, string> = {
  empty_path: "Nothing to copy.",
  not_found: "That item or destination folder no longer exists.",
  not_a_directory: "The destination is not a folder.",
  into_descendant: "A folder cannot be copied into itself.",
  protected_path: "That location cannot be copied.",
  unreadable: "Cannot read that item.",
  unsupported: "That kind of item cannot be copied.",
  failed: "Failed to copy.",
};

/** Copy `path` into the folder `destinationDir`; returns the created path (the daemon picks a
 *  free "copy" name). Throws an Error carrying a user-facing message on failure. */
export async function copyEntry(
  client: PiStudioClient,
  path: string,
  destinationDir: string,
): Promise<string> {
  const response = await client.connection.request<{
    ok: boolean;
    destination?: string;
    error?: string;
  }>("file_copy_request", { path, destinationDir });
  if (!response.ok) {
    const code = response.error ?? "";
    throw new Error(ERROR_MESSAGES[code] ?? (code || "Failed to copy"));
  }
  return response.destination ?? `${destinationDir}/${path.split("/").pop() ?? ""}`;
}
