/**
 * `use-explorer` — TanStack Query wrapper over `file_explorer_request` (POC `loadFiles`,
 * POC_TO_APP_PLAN_UI.md §4.7 / §3 `hooks/use-explorer.ts`). Directory listings are read-through
 * cached, keyed by resolved path — components resolve `~` via `resolveTildePath` before calling.
 */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { PiStudioClient } from "@av-pi-studio/client";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { rpcKeys } from "../lib/connection/rpc-keys.js";

export interface ExplorerEntry {
  name: string;
  kind: "file" | "directory" | "symlink" | "other";
  size?: number;
  mtimeMs?: number;
}

interface RawExplorerEntry {
  name?: string;
  kind?: string;
  type?: string;
  size?: number;
  mtimeMs?: number;
}

interface ExplorerDirectoryResult {
  ok: true;
  kind: "directory";
  path: string;
  resolvedPath: string;
  entries: RawExplorerEntry[];
}

interface ExplorerTextResult {
  ok: true;
  kind: "text";
  path: string;
  resolvedPath: string;
  content: string;
  size: number;
}

/** A path that names a file: the daemon answers with a preview (`text`) or metadata (`binary`)
 * and no `entries`. */
interface ExplorerFileResult {
  ok: true;
  kind: "binary";
  path: string;
  resolvedPath: string;
}

interface ExplorerErrorResult {
  ok: false;
  error: string;
}

type ExplorerResult =
  | ExplorerDirectoryResult
  | ExplorerTextResult
  | ExplorerFileResult
  | ExplorerErrorResult;

interface ExplorerRpcResponse {
  result?: ExplorerResult;
}

export interface ExplorerListing {
  path: string;
  entries: ExplorerEntry[];
}

/** What `fetchExplorerListing` resolves to: `kind: "file"` means the requested path is a file, not
 * a folder (its `entries` are empty, indistinguishable from an empty folder without the kind). */
export interface ResolvedExplorerListing extends ExplorerListing {
  kind: "directory" | "file";
}

function normalizeEntry(e: RawExplorerEntry): ExplorerEntry {
  const kind = e.kind === "directory" || e.type === "directory" ? "directory" : "file";
  return { name: e.name ?? "", kind, size: e.size, mtimeMs: e.mtimeMs };
}

/** Dirs first (alphabetical), then files (alphabetical) — POC `fileList.sort`. */
function sortEntries(entries: ExplorerEntry[]): ExplorerEntry[] {
  return entries.slice().sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

/** Shared fetch — used by both the single-path `useExplorer` and the multi-path tree query
 * (`useExplorerTree`, one TanStack Query per expanded directory). */
export async function fetchExplorerListing(
  client: PiStudioClient,
  path: string,
): Promise<ResolvedExplorerListing> {
  const response = await client.connection.request<ExplorerRpcResponse>("file_explorer_request", {
    path,
  });
  const result = response.result;
  if (!result || result.ok === false) {
    throw new Error(result && "error" in result ? result.error : "explorer request failed");
  }
  const entries = "entries" in result ? (result.entries ?? []) : [];
  return {
    kind: result.kind === "directory" ? "directory" : "file",
    path: result.resolvedPath ?? path,
    entries: sortEntries(entries.map(normalizeEntry)),
  };
}

export interface UseExplorerOptions {
  enabled?: boolean;
  /** Keep showing the previous path's listing (`isPlaceholderData`) while the next one loads. */
  keepPrevious?: boolean;
}

/** Single-path listing. Daemon errors (`not_found`, `unreadable`, ...) are deterministic, so they are
 * not retried: the caller shows them at once. */
export function useExplorer(
  path: string,
  { enabled = true, keepPrevious = false }: UseExplorerOptions = {},
) {
  const client = useConnectionStore((s) => s.client);

  return useQuery({
    queryKey: rpcKeys.explorer(path),
    queryFn: () => {
      if (!client) throw new Error("not connected");
      return fetchExplorerListing(client, path);
    },
    enabled: Boolean(client) && Boolean(path) && enabled,
    placeholderData: keepPrevious ? keepPreviousData : undefined,
    retry: false,
  });
}
