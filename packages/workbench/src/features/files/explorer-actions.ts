/**
 * Explorer actions that run a batch — drop, paste and delete — on top of `runBatch`: plan against
 * the target's listing, ask once about conflicting moves (Replace / Skip / Cancel), run, then report
 * the result and select what landed. Store and
 * host access happens here so `FileExplorer.tsx` only wires events to these functions.
 */

import type { PiStudioClient } from "@av-pi-studio/client";
import type { QueryClient } from "@tanstack/react-query";
import { useToastStore } from "@av-pi-studio/ui-library";
import { fetchExplorerListing, type ExplorerListing } from "../../hooks/use-explorer.js";
import { getHost } from "../../host/install.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { useConflictStore } from "../../stores/conflict-store.js";
import { useExplorerStore } from "../../stores/explorer-store.js";
import { planCopy, planMove } from "./batch-plan.js";
import { createBatchPort } from "./batch-port.js";
import { runBatch, type BatchItem, type BatchKind, type BatchResult } from "./batch-ops.js";
import { deleteConfirmText, formatFailures, summarizeBatch } from "./batch-summary.js";
import type { TreeRow } from "./file-tree.js";

export interface ExplorerActionContext {
  client: PiStudioClient;
  queryClient: QueryClient;
  workspaceCwd: string | null;
  /** Show the explorer's transient status line. */
  setStatus(text: string, error: boolean): void;
  /** Called when a batch is over, so the explorer can prune its selection against fresh rows. */
  afterBatch(): void;
}

function basename(path: string): string {
  return path.split("/").pop() || path;
}

/** Names already in `dir`: from the cached listing, fetched when there is none. */
async function listedNames(ctx: ExplorerActionContext, dir: string): Promise<Set<string>> {
  const key = rpcKeys.explorer(dir);
  try {
    const listing =
      ctx.queryClient.getQueryData<ExplorerListing>(key) ??
      (await ctx.queryClient.fetchQuery<ExplorerListing>({
        queryKey: key,
        queryFn: () => fetchExplorerListing(ctx.client, dir),
      }));
    return new Set(listing.entries.map((e) => e.name));
  } catch {
    return new Set();
  }
}

/** Make sure `dir`'s cached listing is current: an inactive query is only marked stale by the
 *  batch's invalidation, and a stale list would not hold the rows about to be selected. */
async function refreshIfStale(ctx: ExplorerActionContext, dir: string): Promise<void> {
  const key = rpcKeys.explorer(dir);
  const state = ctx.queryClient.getQueryState(key);
  if (state?.data !== undefined && !state.isInvalidated) return;
  try {
    await ctx.queryClient.fetchQuery<ExplorerListing>({
      queryKey: key,
      queryFn: () => fetchExplorerListing(ctx.client, dir),
      staleTime: 0,
    });
  } catch {
    // The selection simply finds no rows to keep.
  }
}

function toast(text: string, variant: "warning" | "default" = "default"): void {
  useToastStore.getState().show(text, { variant });
}

/** Report a finished batch: status line and one failure alert. */
async function report(
  ctx: ExplorerActionContext,
  kind: BatchKind,
  result: BatchResult,
  targetName: string,
): Promise<void> {
  const { text, error } = summarizeBatch({ kind, result, targetName });
  if (text !== "") ctx.setStatus(text, error);
  if (result.failures.length > 0) {
    await getHost().dialogs.alert(formatFailures(kind, result.failures));
  }
}

export interface TransferOutcome {
  /** Null when nothing ran (all no-ops, cancelled, or another batch was running). */
  result: BatchResult | null;
}

/**
 * Move or copy `sources` into `targetDir` (drop, or paste). A move onto existing names asks once:
 * Replace overwrites them, Skip leaves them out, Cancel changes nothing.
 */
export async function transfer(
  ctx: ExplorerActionContext,
  kind: "move" | "copy",
  sources: readonly string[],
  targetDir: string,
): Promise<TransferOutcome> {
  const targetName = basename(targetDir);
  const plan =
    kind === "move"
      ? planMove(sources, targetDir, await listedNames(ctx, targetDir))
      : planCopy(sources, targetDir);
  const conflicts = plan.filter((p) => p.status === "conflict").length;
  let overwrite = false;
  if (conflicts > 0) {
    const choice = await useConflictStore.getState().ask({ count: conflicts, dirName: targetName });
    if (choice === "cancel") return { result: null };
    overwrite = choice === "replace";
  }
  // A copy into itself is not dropped silently: the daemon refuses it and the alert names it.
  const items: BatchItem[] =
    kind === "move" ? plan : plan.map(({ source, destination }) => ({ source, destination }));
  const runnable = items.filter(
    (i) => i.status === undefined || i.status === "ok" || (overwrite && i.status === "conflict"),
  );
  if (runnable.length === 0) return { result: null };

  const port = createBatchPort(ctx.queryClient, ctx.workspaceCwd);
  const result = await runBatch(kind, items, ctx.client, port, {
    overwrite,
    onProgress: (text) => ctx.setStatus(text, false),
  });
  if (result.refused) {
    toast("Another file operation is running", "warning");
    return { result: null };
  }
  try {
    if (result.done.length > 0) {
      await refreshIfStale(ctx, targetDir);
      const store = useExplorerStore.getState();
      store.expand(targetDir);
      const landed = result.done.map((d) => d.destination);
      const last = landed[landed.length - 1] ?? null;
      store.applySelection({ selection: new Set(landed), anchor: last, focus: last });
    }
    await report(ctx, kind, result, targetName);
  } finally {
    ctx.afterBatch();
  }
  return { result };
}

/** Paste the clipboard into `targetDir`; a pasted cut leaves only what did not move on it. */
export async function paste(ctx: ExplorerActionContext, targetDir: string): Promise<void> {
  const clipboard = useExplorerStore.getState().clipboard;
  if (!clipboard) return;
  const { result } = await transfer(
    ctx,
    clipboard.mode === "cut" ? "move" : "copy",
    clipboard.paths,
    targetDir,
  );
  if (clipboard.mode !== "cut" || !result || result.done.length === 0) return;
  const moved = new Set(result.done.map((d) => d.source));
  const rest = clipboard.paths.filter((p) => !moved.has(p));
  useExplorerStore.getState().setClipboard(rest.length > 0 ? { mode: "cut", paths: rest } : null);
}

/** Confirm once, then delete `paths` (permanent). `rows` supplies names and kinds for the text. */
export async function deletePaths(
  ctx: ExplorerActionContext,
  paths: readonly string[],
  rows: readonly TreeRow[],
): Promise<void> {
  if (paths.length === 0) return;
  const entries = paths.map((path) => {
    const row = rows.find((r) => (r.kind === "file" || r.kind === "directory") && r.path === path);
    return { name: basename(path), isDirectory: row?.kind === "directory" };
  });
  if (!(await getHost().dialogs.confirm(deleteConfirmText(entries)))) return;

  const port = createBatchPort(ctx.queryClient, ctx.workspaceCwd);
  const result = await runBatch(
    "delete",
    paths.map((source) => ({ source, destination: source })),
    ctx.client,
    port,
    { onProgress: (text) => ctx.setStatus(text, false) },
  );
  if (result.refused) {
    toast("Another file operation is running", "warning");
    return;
  }
  try {
    await report(ctx, "delete", result, "");
  } finally {
    ctx.afterBatch();
  }
}
