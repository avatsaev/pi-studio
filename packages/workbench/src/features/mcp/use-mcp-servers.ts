/**
 * Settings → MCP Servers data and operations (swe/features/mcp-servers.md § Panel, § Data).
 * The list and the 60-second daemon status cache are separate TanStack queries. Daemon pushes
 * invalidate the former and replace the latter, so another window's write and the status run it
 * starts reach an already-open panel without polling.
 *
 * Component-independent cache/refusal decisions are exported for node tests, following the
 * workbench's no-jsdom convention. All RPCs go through `PiStudioClient`, never the raw socket.
 */

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import type { PiStudioClient } from "@av-pi-studio/client";
import type {
  McpServerView,
  McpServersImportResponse,
  McpServersListResponse,
  McpServersPatchResponse,
  McpServersRemoveResponse,
  McpServersSaveResponse,
  McpServersSetOptionsResponse,
  McpStatusSnapshot,
} from "@av-pi-studio/protocol";
import { useToastStore } from "@av-pi-studio/ui-library";
import { useOpenClient } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import type { McpImportRequestPayload } from "./mcp-import.js";
import type { McpSavePayload } from "./mcp-server-form.js";
import { mcpRefusalText } from "./mcp-servers-view.js";

type McpSubscriptions = Pick<PiStudioClient, "onMcpServersChanged" | "onMcpServerStatusUpdate">;
type McpQueryCache = Pick<QueryClient, "invalidateQueries" | "setQueryData">;

/**
 * A write invalidates the daemon's status cache and starts a new run, whose result arrives later
 * as a push. Until then the old `ready` snapshot must not be read as "this new server is
 * Unavailable": rows read as Checking while a run is in flight (finding 10).
 */
export function mcpStatusAfterWrite(
  status: McpStatusSnapshot | undefined,
): McpStatusSnapshot | undefined {
  if (status === undefined || status.state === "none" || status.state === "running") return status;
  const { reason: _reason, ...rest } = status;
  return { ...rest, state: "running" };
}

function markMcpStatusRunning(queryClient: McpQueryCache): void {
  queryClient.setQueryData(rpcKeys.mcpServersStatus(), (current: McpStatusSnapshot | undefined) =>
    mcpStatusAfterWrite(current),
  );
}

/** Wire both MCP pushes to their query cache. Returned cleanup removes both subscriptions. */
export function bindMcpServerQueries(
  client: McpSubscriptions,
  queryClient: McpQueryCache,
): () => void {
  const offChanged = client.onMcpServersChanged(() => {
    void queryClient.invalidateQueries({ queryKey: rpcKeys.mcpServersList() });
    markMcpStatusRunning(queryClient);
  });
  const offStatus = client.onMcpServerStatusUpdate((status) => {
    queryClient.setQueryData(rpcKeys.mcpServersStatus(), status);
  });
  return () => {
    offChanged();
    offStatus();
  };
}

/** `mcp_servers_list_request`, plus both push subscriptions for this open connection. A reconnect
 *  explicitly re-lists and re-reads status: either side may have changed while the link was down. */
export function useMcpServersQuery() {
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
      void queryClient.invalidateQueries({ queryKey: rpcKeys.mcpServersList() });
      void queryClient.invalidateQueries({ queryKey: rpcKeys.mcpServersStatus() });
    }
    return bindMcpServerQueries(client, queryClient);
  }, [client, queryClient]);

  return useQuery<McpServersListResponse>({
    queryKey: rpcKeys.mcpServersList(),
    queryFn: () => {
      if (!client) throw new Error("not connected");
      return client.listMcpServers();
    },
    enabled: Boolean(client),
  });
}

/** `mcp_servers_status_request` on panel mount/open. The daemon decides whether its cached run is
 *  fresh enough; Test is the explicit `refresh: true` operation below. */
export function useMcpServerStatusQuery() {
  const client = useOpenClient();
  return useQuery<McpStatusSnapshot>({
    queryKey: rpcKeys.mcpServersStatus(),
    queryFn: async () => {
      if (!client) throw new Error("not connected");
      const answer = await client.getMcpServerStatus();
      if (!answer.ok || !answer.status) {
        throw new Error(mcpRefusalText(answer.error, answer.message) ?? "Could not load status.");
      }
      return answer.status;
    },
    enabled: Boolean(client),
  });
}

/** Pi's default is true when `autoEnableCodemode` is absent from `mcp.json`. */
export function mcpAutoEnableCodemode(
  data: Pick<McpServersListResponse, "autoEnableCodemode"> | undefined,
): boolean {
  return data?.autoEnableCodemode ?? true;
}

/** D14: a damaged file is a read-only panel, not an empty document that can be overwritten. */
export function mcpConfigUnreadable(data: McpServersListResponse | undefined): boolean {
  return data?.ok === false && data.error === "config_unreadable";
}

export type McpListMutationAnswer =
  | McpServersSaveResponse
  | McpServersPatchResponse
  | McpServersRemoveResponse
  | McpServersImportResponse;

export type McpWriteOutcome = "written" | "stale" | "failed";

export function mcpSavedToastText(name: string): string {
  return `Saved MCP server “${name}”.`;
}

export function mcpImportedToastText(count: number): string {
  return count === 1 ? "Imported 1 MCP server." : `Imported ${count} MCP servers.`;
}

/** A form/import dialog closes on a write or on `stale` (already toasted and re-listed); every
 *  other refusal stays open with its inline error so the user can correct and retry. */
export function mcpWriteDialogCloses(outcome: McpWriteOutcome): boolean {
  return outcome !== "failed";
}

/** Replace only the rows with the post-write answer, retaining the path/banner/options fields that
 *  a patch/remove response does not repeat. The daemon's push still re-lists the whole document. */
export function mcpListAfterMutation(
  current: McpServersListResponse,
  answer: McpListMutationAnswer,
): McpServersListResponse {
  return { ...current, servers: answer.servers ?? [] };
}

/** Apply a set-options answer, including `undefined` for a removed key (Pi's default). */
export function mcpListAfterOptions(
  current: McpServersListResponse,
  answer: McpServersSetOptionsResponse,
): McpServersListResponse {
  const next = { ...current };
  if (answer.autoEnableCodemode === undefined) delete next.autoEnableCodemode;
  else next.autoEnableCodemode = answer.autoEnableCodemode;
  return next;
}

export interface McpRefusalDecision {
  stale: boolean;
  text: string;
}

/** One shared refusal rule for every MCP operation: stale is a toast + re-list, everything else is
 *  inline text at the control that issued the request. */
export function mcpRefusalDecision(answer: {
  error?: string;
  message?: string;
}): McpRefusalDecision {
  return {
    stale: answer.error === "stale",
    text: mcpRefusalText(answer.error, answer.message) ?? "The request failed.",
  };
}

export interface McpRefusalEffects {
  showStaleToast: (text: string) => void;
  relist: () => void;
  showInline: (text: string) => void;
}

/** Execute the refusal decision with injected UI/cache effects so stale handling itself is tested
 *  without mounting a hook. */
export function handleMcpRefusal(
  answer: { error?: string; message?: string },
  effects: McpRefusalEffects,
): "stale" | "failure" {
  const refusal = mcpRefusalDecision(answer);
  if (refusal.stale) {
    effects.showStaleToast(refusal.text);
    effects.relist();
    return "stale";
  }
  effects.showInline(refusal.text);
  return "failure";
}

export type McpOperation =
  | { kind: "options" }
  | { kind: "save"; name: string }
  | { kind: "import" }
  | { kind: "patch" | "remove" | "signOut" | "test"; name: string };

export interface McpOperationFailure {
  operation: McpOperation;
  text: string;
}

interface DomainAnswer {
  ok: boolean;
  error?: string;
  message?: string;
}

export interface UseMcpServerOperations {
  operation: McpOperation | null;
  failure: McpOperationFailure | null;
  dismissFailure: () => void;
  setAutoEnableCodemode: (enabled: boolean) => Promise<boolean>;
  setEnabled: (server: McpServerView, enabled: boolean) => Promise<boolean>;
  /** `mcp_servers_save_request` from the add/edit form; stale toasts and re-lists. */
  save: (payload: McpSavePayload) => Promise<McpWriteOutcome>;
  /** The single `mcp_servers_import_request` of the Paste-JSON dialog. */
  importServers: (payload: McpImportRequestPayload) => Promise<McpWriteOutcome>;
  /** `stale` lets the dialog close and reopen against the freshly listed hash; other failures
   *  stay open (notably sign_out_failed, where the user may untick Also sign out). */
  remove: (server: McpServerView, signOut: boolean) => Promise<"removed" | "stale" | "failed">;
  signOut: (server: McpServerView) => Promise<boolean>;
  test: (server: McpServerView) => Promise<boolean>;
}

type McpRunOutcome = "success" | "stale" | "failure";

/** One operation at a time in this panel. Writes use the entry hash the user actually saw; `stale`
 *  never overwrites that external edit. Successful patch/remove answers update the visible rows,
 *  while the daemon broadcast performs the authoritative full re-list. */
export function useMcpServerOperations(): UseMcpServerOperations {
  const client = useOpenClient();
  const queryClient = useQueryClient();
  const [operation, setOperation] = useState<McpOperation | null>(null);
  const [failure, setFailure] = useState<McpOperationFailure | null>(null);
  const busy = useRef(false);

  async function run<A extends DomainAnswer>(
    next: McpOperation,
    request: (connected: PiStudioClient) => Promise<A>,
    apply: (answer: A) => void,
  ): Promise<McpRunOutcome> {
    if (!client || busy.current) return "failure";
    busy.current = true;
    setOperation(next);
    setFailure(null);
    try {
      const answer = await request(client);
      if (!answer.ok) {
        return handleMcpRefusal(answer, {
          showStaleToast: (text) => useToastStore.getState().show(text, { variant: "warning" }),
          relist: () => {
            void queryClient.invalidateQueries({ queryKey: rpcKeys.mcpServersList() });
          },
          showInline: (text) => setFailure({ operation: next, text }),
        });
      }
      apply(answer);
      return "success";
    } catch (error) {
      setFailure({
        operation: next,
        text: error instanceof Error ? error.message : "The request failed.",
      });
      return "failure";
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }

  function applyListAnswer(answer: McpListMutationAnswer): void {
    queryClient.setQueryData<McpServersListResponse | undefined>(
      rpcKeys.mcpServersList(),
      (current) => (current ? mcpListAfterMutation(current, answer) : current),
    );
  }

  async function test(server: McpServerView): Promise<boolean> {
    const outcome = await run(
      { kind: "test", name: server.name },
      (connected) => connected.getMcpServerStatus({ refresh: true }),
      (answer) => {
        if (!answer.status) throw new Error("Pi returned no MCP status.");
        queryClient.setQueryData(rpcKeys.mcpServersStatus(), answer.status);
      },
    );
    return outcome === "success";
  }

  return {
    operation,
    failure,
    dismissFailure: () => setFailure(null),
    setAutoEnableCodemode: async (enabled) => {
      const outcome = await run(
        { kind: "options" },
        (connected) => connected.setMcpServerOptions({ autoEnableCodemode: enabled }),
        (answer) => {
          queryClient.setQueryData<McpServersListResponse | undefined>(
            rpcKeys.mcpServersList(),
            (current) => (current ? mcpListAfterOptions(current, answer) : current),
          );
        },
      );
      return outcome === "success";
    },
    setEnabled: async (server, enabled) => {
      const outcome = await run(
        { kind: "patch", name: server.name },
        (connected) =>
          connected.patchMcpServer({ name: server.name, expectedHash: server.entryHash, enabled }),
        applyListAnswer,
      );
      return outcome === "success";
    },
    remove: async (server, signOut) => {
      const outcome = await run(
        { kind: "remove", name: server.name },
        (connected) =>
          connected.removeMcpServer({
            name: server.name,
            expectedHash: server.entryHash,
            signOut,
          }),
        applyListAnswer,
      );
      if (outcome === "success") {
        useToastStore.getState().show(`Removed MCP server “${server.name}”.`, {
          variant: "success",
        });
        return "removed";
      }
      return outcome === "stale" ? "stale" : "failed";
    },
    save: async (payload) => {
      const outcome = await run(
        { kind: "save", name: payload.name },
        (connected) => connected.saveMcpServer(payload),
        applyListAnswer,
      );
      if (outcome === "success") {
        useToastStore.getState().show(mcpSavedToastText(payload.name), { variant: "success" });
        return "written";
      }
      return outcome === "stale" ? "stale" : "failed";
    },
    importServers: async (payload) => {
      const outcome = await run(
        { kind: "import" },
        (connected) => connected.importMcpServers(payload),
        applyListAnswer,
      );
      if (outcome === "success") {
        useToastStore
          .getState()
          .show(mcpImportedToastText(Object.keys(payload.servers).length), { variant: "success" });
        return "written";
      }
      return outcome === "stale" ? "stale" : "failed";
    },
    signOut: async (server) => {
      const signedOut = await run(
        { kind: "signOut", name: server.name },
        (connected) => connected.signOutMcpServer(server.name),
        () => {},
      );
      if (signedOut === "success") {
        useToastStore.getState().show(`Signed out of MCP server “${server.name}”.`, {
          variant: "success",
        });
        // Signing out changes OAuth state, not mcp.json, so no list push is expected.
        await test(server);
      }
      return signedOut === "success";
    },
    test,
  };
}
