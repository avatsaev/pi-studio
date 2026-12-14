/**
 * The real `BatchPort` (`batch-ops.ts`) wired to the query cache and the explorer / tab stores.
 */

import type { QueryClient } from "@tanstack/react-query";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { useExplorerStore } from "../../stores/explorer-store.js";
import { useTabStore } from "../../stores/tab-store.js";
import type { BatchPort } from "./batch-ops.js";
import { openFileTab } from "./open-file-tab.js";

export function createBatchPort(queryClient: QueryClient, workspaceCwd: string | null): BatchPort {
  return {
    invalidateDir: (dir) => queryClient.invalidateQueries({ queryKey: rpcKeys.explorer(dir) }),
    getTabs: () => useTabStore.getState().tabs,
    closeByPathPrefix: (prefix) => useTabStore.getState().closeByPathPrefix(prefix),
    openFile: (path) => openFileTab(path, workspaceCwd || "~"),
    repathAfterMove: (from, to, toParent) =>
      useExplorerStore.getState().repathAfterMove(from, to, toParent),
    forgetDeleted: (paths, focusDir) => useExplorerStore.getState().forgetDeleted(paths, focusDir),
  };
}
