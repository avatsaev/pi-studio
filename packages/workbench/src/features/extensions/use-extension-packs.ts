/**
 * `useExtensionPacksQuery`/`useExtensionPackOperations` — the Extensions panel's data (sprint-160/
 * task-003; swe/features/extension-packs-settings.md § Public contract 4). The pure decisions (the
 * next selection, the confirm text, what the switches show) are exported for tests.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ExtensionPacksListResponse, ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import { useConnectionStore, useOpenClient } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { reportLines } from "./extensions-presentation.js";

/** What the panel is waiting for: one pack's switch, or "Sync now". At most one at a time. */
export type PackOperation = { kind: "set"; pack: string; action: "on" | "off" } | { kind: "sync" };

/** How a pack operation ended: the daemon's answer, or a transport error (timeout, dropped link). */
export type PackOperationOutcome = ExtensionPacksSetResponse | Error;

/** The last finished operation; `pack` is `undefined` for "Sync now". */
export interface PackOperationResult {
  pack: string | undefined;
  outcome: PackOperationOutcome;
}

/** The selection after switching `pack` on or off. */
export function nextSelection(selected: readonly string[], pack: string, on: boolean): string[] {
  const rest = selected.filter((id) => id !== pack);
  return on ? [...rest, pack] : rest;
}

/** The confirm shown before a pack is switched off (E10). */
export function turnOffConfirmText(title: string): string {
  return `Turn off ${title}? Its packages that Pi Studio installed are removed from this daemon. Agents already running keep them until they restart.`;
}

/** A set/sync answer as the cached list: the same daemon data without the request's outcome fields. */
export function asListResponse(answer: ExtensionPacksSetResponse): ExtensionPacksListResponse {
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

/** "A sync is running on this daemon": one is, and it is not this panel's own request. */
export function syncRunningElsewhere(
  data: Pick<ExtensionPacksListResponse, "syncInProgress">,
  operation: PackOperation | null,
): boolean {
  return data.syncInProgress === true && operation === null;
}

/** The switches and "Sync now" are disabled while any request is in flight or a sync runs elsewhere. */
export function controlsDisabled(
  data: Pick<ExtensionPacksListResponse, "syncInProgress">,
  operation: PackOperation | null,
): boolean {
  return operation !== null || syncRunningElsewhere(data, operation);
}

/** A pack's switch position: its target while its own operation is in flight, else the selection. */
export function switchChecked(
  selected: readonly string[],
  pack: string,
  operation: PackOperation | null,
): boolean {
  if (operation?.kind === "set" && operation.pack === pack) return operation.action === "on";
  return selected.includes(pack);
}

/** "Installing…" / "Removing…" while this pack's own operation is in flight. */
export function operationLabel(pack: string, operation: PackOperation | null): string | undefined {
  if (operation?.kind !== "set" || operation.pack !== pack) return undefined;
  return operation.action === "on" ? "Installing…" : "Removing…";
}

/** What to print under a finished request: lines and whether they report a failure. */
export function describeOutcome(outcome: PackOperationOutcome): {
  lines: string[];
  failed: boolean;
} {
  if (outcome instanceof Error) return { lines: [outcome.message], failed: true };
  const lines = outcome.report ? reportLines(outcome.report) : [];
  if (!outcome.ok) {
    return { lines: [outcome.error ?? "The request failed.", ...lines], failed: true };
  }
  return { lines, failed: (outcome.report?.failures.length ?? 0) > 0 };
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
  /** How the last finished request ended, until the next one starts or `dismissResult`. */
  result: PackOperationResult | null;
  /** Switches `pack` on or off from the current `selected`; ignored while another request runs. */
  setPack: (selected: readonly string[], pack: string, on: boolean) => Promise<void>;
  /** "Sync now": installs pending and failed entries without changing the selection. */
  syncNow: () => Promise<void>;
  dismissResult: () => void;
}

/** One pack operation at a time (`extension_packs_set_request` with `packs`, or without for "Sync
 *  now"). The SDK waits up to 15 minutes for the answer, so neither a slow install nor a long sync
 *  times out or re-enables the controls early. The answer replaces the cached list; a transport error
 *  keeps the cache and re-lists, because the daemon finishes the work regardless (P15). */
export function useExtensionPackOperations(): UseExtensionPackOperations {
  const client = useConnectionStore((s) => s.client);
  const queryClient = useQueryClient();
  const [operation, setOperation] = useState<PackOperation | null>(null);
  const [result, setResult] = useState<PackOperationResult | null>(null);
  const busy = useRef(false);

  async function run(
    next: PackOperation,
    pack: string | undefined,
    request: (c: NonNullable<typeof client>) => Promise<ExtensionPacksSetResponse>,
  ) {
    if (!client || busy.current) return;
    busy.current = true;
    setOperation(next);
    setResult(null);
    try {
      const answer = await request(client);
      queryClient.setQueryData(rpcKeys.extensionPacks(), asListResponse(answer));
      setResult({ pack, outcome: answer });
    } catch (err) {
      setResult({ pack, outcome: err instanceof Error ? err : new Error(String(err)) });
      void queryClient.invalidateQueries({ queryKey: rpcKeys.extensionPacks() });
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  return {
    operation,
    result,
    setPack: (selected, pack, on) =>
      run({ kind: "set", pack, action: on ? "on" : "off" }, pack, (c) =>
        c.setExtensionPacks(nextSelection(selected, pack, on)),
      ),
    syncNow: () => run({ kind: "sync" }, undefined, (c) => c.syncExtensionPacks()),
    dismissResult: () => setResult(null),
  };
}
