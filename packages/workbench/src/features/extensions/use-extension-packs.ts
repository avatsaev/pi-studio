/**
 * `useExtensionPacksQuery`/`useExtensionPackOperations` — the Extensions panel's pack data
 * (sprint-160/task-003; swe/features/extension-packs-settings.md § Public contract 4, § Update,
 * § Panel layout). The pure decisions (the next selection, the confirm texts, the labels, what a
 * finished request says) are exported for tests.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  ExtensionPacksListResponse,
  ExtensionPacksSetResponse,
  ExtensionsUpdateResponse,
} from "@av-pi-studio/protocol";
import { useToastStore } from "@av-pi-studio/ui-library";
import { useConnectionStore, useOpenClient } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { reportLines } from "./extensions-presentation.js";

/** What the panel is waiting for: Add pack or Remove pack, "Install missing" (a sync) or "Update
 *  all". At most one at a time. */
export type PackOperation =
  | { kind: "set"; pack: string; action: "on" | "off" }
  | { kind: "sync" }
  | { kind: "update" };

/** A set/sync or an update answer: both carry the list fields and `ok`/`error`. */
export type PackOperationAnswer = ExtensionPacksSetResponse | ExtensionsUpdateResponse;

/** How a pack operation ended: the daemon's answer, or a transport error (timeout, dropped link). */
export type PackOperationOutcome = PackOperationAnswer | Error;

/** The last failed operation; `pack` is `undefined` for "Install missing" and "Update all". */
export interface PackOperationFailure {
  pack: string | undefined;
  outcome: PackOperationOutcome;
}

/** The selection after switching `pack` on or off. */
export function nextSelection(selected: readonly string[], pack: string, on: boolean): string[] {
  const rest = selected.filter((id) => id !== pack);
  return on ? [...rest, pack] : rest;
}

/** The confirm shown before a pack is removed (E10). */
export function removePackConfirmText(title: string): string {
  return `Remove the ${title} pack? Pi Studio uninstalls the packages it installed from it. Agents already running keep them until they restart.`;
}

/** The confirm shown before "Update all": it reaches every unpinned Pi package, not only the packs'. */
export const UPDATE_ALL_CONFIRM_TEXT =
  "Update every unpinned Pi package on this daemon, including packages installed outside these packs? This can take several minutes. Agents already running keep the old versions until they restart.";

/** An answer as the cached list: the same daemon data without the request's outcome fields. */
export function asListResponse(answer: PackOperationAnswer): ExtensionPacksListResponse {
  return {
    type: "extension_packs_list_response",
    requestId: answer.requestId,
    autoSync: answer.autoSync,
    selected: answer.selected,
    packs: answer.packs,
    ...(answer.lastSync ? { lastSync: answer.lastSync } : {}),
    ...(answer.syncInProgress !== undefined ? { syncInProgress: answer.syncInProgress } : {}),
  };
}

/** "Another install or update is running on this daemon": one is, and it is not this panel's own
 *  request. */
export function syncRunningElsewhere(
  data: Pick<ExtensionPacksListResponse, "syncInProgress">,
  operation: PackOperation | null,
): boolean {
  return data.syncInProgress === true && operation === null;
}

/** The switches and both buttons are disabled while any request is in flight or another runs. */
export function controlsDisabled(
  data: Pick<ExtensionPacksListResponse, "syncInProgress">,
  operation: PackOperation | null,
): boolean {
  return operation !== null || syncRunningElsewhere(data, operation);
}

/** "Adding…" / "Removing…" while this pack's own operation is in flight. */
export function operationLabel(pack: string, operation: PackOperation | null): string | undefined {
  if (operation?.kind !== "set" || operation.pack !== pack) return undefined;
  return operation.action === "on" ? "Adding…" : "Removing…";
}

/** What to print under a finished request: lines and whether they report a failure. */
export function describeOutcome(outcome: PackOperationOutcome): {
  lines: string[];
  failed: boolean;
} {
  if (outcome instanceof Error) return { lines: [outcome.message], failed: true };
  if (outcome.type === "extensions_update_response") {
    return outcome.ok
      ? { lines: ["Pi packages updated."], failed: false }
      : { lines: [outcome.error ?? "The update failed."], failed: true };
  }
  const lines = outcome.report ? reportLines(outcome.report) : [];
  if (!outcome.ok) {
    return { lines: [outcome.error ?? "The request failed.", ...lines], failed: true };
  }
  return { lines, failed: (outcome.report?.failures.length ?? 0) > 0 };
}

const SUCCESS_TEXT = {
  on: "Pack added.",
  off: "Pack removed.",
  sync: "Nothing was missing.",
} as const;

/** The toast an operation that worked shows: its report lines when it has any. */
export function packSuccessText(operation: PackOperation, lines: readonly string[]): string {
  if (lines.length > 0) return lines.join("; ");
  if (operation.kind === "set") return SUCCESS_TEXT[operation.action];
  if (operation.kind === "sync") return SUCCESS_TEXT.sync;
  return "Pi packages updated.";
}

/** `extension_packs_list_request`, kept current by `extension_packs_changed` for as long as the
 *  connection is open and re-listed after the link comes back (a request may have finished in
 *  between — P15). */
export function useExtensionPacksQuery() {
  const client = useOpenClient();
  const queryClient = useQueryClient();
  const dropped = useRef(false);

  useEffect(() => {
    if (!client) {
      dropped.current = true;
      return;
    }
    if (dropped.current) {
      dropped.current = false;
      void queryClient.invalidateQueries({ queryKey: rpcKeys.extensionPacks() });
    }
    return client.onExtensionPacksChanged(() => {
      void queryClient.invalidateQueries({ queryKey: rpcKeys.extensionPacks() });
    });
  }, [client, queryClient]);

  return useQuery<ExtensionPacksListResponse>({
    queryKey: rpcKeys.extensionPacks(),
    queryFn: () => {
      if (!client) throw new Error("not connected");
      return client.listExtensionPacks();
    },
    enabled: Boolean(client),
  });
}

export interface UseExtensionPackOperations {
  /** The request in flight, if any. */
  operation: PackOperation | null;
  /** How the last failed request ended, until the next one starts or `dismissFailure`. A request
   *  that worked shows a toast instead. */
  failure: PackOperationFailure | null;
  /** Add pack (`on`) or Remove pack from the current `selected`; ignored while another runs. */
  setPack: (selected: readonly string[], pack: string, on: boolean) => Promise<void>;
  /** "Install missing": installs pending and failed entries without changing the selection. */
  syncNow: () => Promise<void>;
  /** "Update all": updates every unpinned Pi package on the daemon (`pi update --extensions`). */
  updateAll: () => Promise<void>;
  dismissFailure: () => void;
}

/** One pack operation at a time (`extension_packs_set_request` with `packs`, or without for
 *  "Install missing"; `extensions_update_request` for "Update all"). The SDK waits up to 15 minutes for the
 *  answer, so neither a slow install nor a long sync or update times out or re-enables the controls
 *  early. The answer replaces the cached list; a transport error keeps the cache and re-lists,
 *  because the daemon finishes the work regardless (P15). */
export function useExtensionPackOperations(): UseExtensionPackOperations {
  const client = useConnectionStore((s) => s.client);
  const queryClient = useQueryClient();
  const [operation, setOperation] = useState<PackOperation | null>(null);
  const [failure, setFailure] = useState<PackOperationFailure | null>(null);
  const busy = useRef(false);

  async function run(
    next: PackOperation,
    pack: string | undefined,
    request: (c: NonNullable<typeof client>) => Promise<PackOperationAnswer>,
  ) {
    if (!client || busy.current) return;
    busy.current = true;
    setOperation(next);
    setFailure(null);
    try {
      const answer = await request(client);
      queryClient.setQueryData(rpcKeys.extensionPacks(), asListResponse(answer));
      const { lines, failed } = describeOutcome(answer);
      if (failed) setFailure({ pack, outcome: answer });
      else useToastStore.getState().show(packSuccessText(next, lines), { variant: "success" });
    } catch (err) {
      setFailure({ pack, outcome: err instanceof Error ? err : new Error(String(err)) });
      void queryClient.invalidateQueries({ queryKey: rpcKeys.extensionPacks() });
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  return {
    operation,
    failure,
    setPack: (selected, pack, on) =>
      run({ kind: "set", pack, action: on ? "on" : "off" }, pack, (c) =>
        c.setExtensionPacks(nextSelection(selected, pack, on)),
      ),
    syncNow: () => run({ kind: "sync" }, undefined, (c) => c.syncExtensionPacks()),
    updateAll: () => run({ kind: "update" }, undefined, (c) => c.updateExtensions()),
    dismissFailure: () => setFailure(null),
  };
}
