/**
 * Runs a planned move / copy / delete batch one item at a time: sequential RPCs, a progress line,
 * failures collected without stopping the rest, one listing invalidation per touched parent at
 * the end, and a module-level guard refusing a second batch while one runs. Also owns the tab /
 * tree reconciliation shared with the single move (`FileExplorer.tsx`) and single delete.
 * Everything touching stores or the query cache is injected through `BatchPort`.
 */

import type { PiStudioClient } from "@av-pi-studio/client";
import { dirOf } from "../../lib/paths.js";
import type { DiffTabData, FileTabData, MoleculeTabData, Tab } from "../../stores/tab-store.js";
import type { PlanItem } from "./batch-plan.js";
import { copyEntry } from "./copy-entry.js";
import { deleteEntry } from "./delete-entry.js";
import { moveEntry } from "./move-entry.js";

export type BatchKind = "move" | "copy" | "delete";

/** Store / cache access the runner needs. */
export interface BatchPort {
  /** Refetch the listing of `dir`. */
  invalidateDir(dir: string): Promise<void>;
  getTabs(): readonly Tab[];
  closeByPathPrefix(prefix: string): void;
  openFile(path: string): void;
  repathAfterMove(from: string, to: string, toParent: string): void;
  /** After a delete: drop `paths` from selection, `expanded` and the clipboard and reset focus to
   *  `focusDir` (the deleted items' common parent). */
  forgetDeleted(paths: readonly string[], focusDir: string): void;
}

export interface BatchItem {
  source: string;
  /** Move: full destination path. Copy: `destinationDir/name` (the daemon chooses the real name). */
  destination: string;
  status?: PlanItem["status"];
}

export interface BatchOptions {
  /** Run `conflict` items, replacing the existing destination (move only). */
  overwrite?: boolean;
  onProgress?(text: string): void;
}

export interface BatchFailure {
  source: string;
  message: string;
}

export interface BatchResult {
  /** True when another batch was already running; nothing ran. */
  refused: boolean;
  /** Source → resulting path for each item that succeeded (delete: destination = source). */
  done: { source: string; destination: string }[];
  failures: BatchFailure[];
  closedDiffs: number;
}

const VERBS: Record<BatchKind, string> = { move: "Moving", copy: "Copying", delete: "Deleting" };

let running = false;

/** True while a batch is running. */
export function isBatchRunning(): boolean {
  return running;
}

/** Deepest directory containing every path. */
export function commonParent(paths: readonly string[]): string {
  if (paths.length === 0) return "";
  let parts = dirOf(paths[0] ?? "").split("/");
  for (const p of paths.slice(1)) {
    const other = dirOf(p).split("/");
    let i = 0;
    while (i < parts.length && i < other.length && parts[i] === other[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join("/");
}

function tabPath(t: Tab): string | null | undefined {
  return (t.data as FileTabData | DiffTabData | MoleculeTabData).path;
}

function isPathTab(t: Tab): boolean {
  return t.kind === "file" || t.kind === "diff" || t.kind === "molecule";
}

/**
 * After a successful move: repath tree state, then close tabs under `source` and reopen the one
 * on `source` itself at `destination`. Returns how many diff tabs were closed. `invalidate`
 * refetches both listings now; a batch passes false and invalidates once at the end.
 */
export async function reconcileMove(
  source: string,
  destination: string,
  port: BatchPort,
  invalidate: boolean,
): Promise<{ closedDiffs: number }> {
  const destinationDir = dirOf(destination);
  if (invalidate) {
    await port.invalidateDir(dirOf(source));
    await port.invalidateDir(destinationDir);
  }
  port.repathAfterMove(source, destination, destinationDir);

  // Partition BEFORE closing — closing removes the matching tabs, so counting afterwards reads 0.
  const matches = port.getTabs().filter((t) => {
    if (!isPathTab(t)) return false;
    const path = tabPath(t);
    return path === source || (path?.startsWith(`${source}/`) ?? false);
  });
  const hadTab = matches.some((t) => t.kind !== "diff" && tabPath(t) === source);
  const closedDiffs = matches.filter((t) => t.kind === "diff").length;

  port.closeByPathPrefix(source);
  if (hadTab) port.openFile(destination);
  return { closedDiffs };
}

/** After a successful delete: close tabs under each path and clean up tree state. */
export function reconcileDelete(
  paths: readonly string[],
  port: Pick<BatchPort, "closeByPathPrefix" | "forgetDeleted">,
): void {
  for (const p of paths) port.closeByPathPrefix(p);
  port.forgetDeleted(paths, commonParent(paths));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runBatch(
  kind: BatchKind,
  items: readonly BatchItem[],
  client: PiStudioClient,
  port: BatchPort,
  options: BatchOptions = {},
): Promise<BatchResult> {
  const result: BatchResult = { refused: false, done: [], failures: [], closedDiffs: 0 };
  if (running) return { ...result, refused: true };
  running = true;
  try {
    const overwrite = options.overwrite === true;
    const runnable = items.filter(
      (i) => i.status === undefined || i.status === "ok" || (overwrite && i.status === "conflict"),
    );
    const touched = new Set<string>();
    for (const [index, item] of runnable.entries()) {
      options.onProgress?.(`${VERBS[kind]} ${index + 1} of ${runnable.length}…`);
      try {
        if (kind === "move") {
          const destination = await moveEntry(client, item.source, item.destination, { overwrite });
          const { closedDiffs } = await reconcileMove(item.source, destination, port, false);
          result.closedDiffs += closedDiffs;
          result.done.push({ source: item.source, destination });
          touched.add(dirOf(item.source));
          touched.add(dirOf(destination));
        } else if (kind === "copy") {
          const destination = await copyEntry(client, item.source, dirOf(item.destination));
          result.done.push({ source: item.source, destination });
          touched.add(dirOf(destination));
        } else {
          await deleteEntry(client, item.source);
          result.done.push({ source: item.source, destination: item.source });
          touched.add(dirOf(item.source));
        }
      } catch (err) {
        result.failures.push({ source: item.source, message: errorMessage(err) });
      }
    }
    if (kind === "delete" && result.done.length > 0) {
      reconcileDelete(
        result.done.map((d) => d.source),
        port,
      );
    }
    for (const dir of touched) {
      try {
        await port.invalidateDir(dir);
      } catch {
        // A failed refetch must not hide the batch result.
      }
    }
    return result;
  } finally {
    running = false;
  }
}
