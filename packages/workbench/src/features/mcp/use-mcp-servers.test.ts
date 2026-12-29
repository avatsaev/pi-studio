import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import type { PiStudioClient } from "@av-pi-studio/client";
import type {
  McpServersListResponse,
  McpServersPatchResponse,
  McpStatusSnapshot,
} from "@av-pi-studio/protocol";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { mcpStatusChip } from "./mcp-servers-view.js";
import {
  bindMcpServerQueries,
  handleMcpRefusal,
  mcpAutoEnableCodemode,
  mcpConfigUnreadable,
  mcpImportedToastText,
  mcpListAfterMutation,
  mcpListAfterOptions,
  mcpRefusalDecision,
  mcpStatusAfterWrite,
  mcpSavedToastText,
  mcpWriteDialogCloses,
} from "./use-mcp-servers.js";

function list(overrides: Partial<McpServersListResponse> = {}): McpServersListResponse {
  return {
    type: "mcp_servers_list_response",
    requestId: "list-1",
    ok: true,
    configPath: "/agent/mcp.json",
    logPath: "/agent/mcp.log",
    builtinDisabled: false,
    servers: [
      {
        name: "local",
        entryHash: "old",
        transport: "stdio",
        valid: true,
        enabled: true,
        command: "node",
      },
    ],
    ...overrides,
  };
}

describe("bindMcpServerQueries", () => {
  it("invalidates the list on a change push and replaces status on a status push", () => {
    let changed: (() => void) | undefined;
    let statusHandler: ((status: McpStatusSnapshot) => void) | undefined;
    const offChanged = vi.fn();
    const offStatus = vi.fn();
    const client = {
      onMcpServersChanged(handler: () => void) {
        changed = handler;
        return offChanged;
      },
      onMcpServerStatusUpdate(handler: (status: McpStatusSnapshot) => void) {
        statusHandler = handler;
        return offStatus;
      },
    } as unknown as Pick<PiStudioClient, "onMcpServersChanged" | "onMcpServerStatusUpdate">;
    const invalidateQueries = vi.fn();
    const setQueryData = vi.fn();
    const cache = { invalidateQueries, setQueryData } as unknown as Pick<
      QueryClient,
      "invalidateQueries" | "setQueryData"
    >;

    const unbind = bindMcpServerQueries(client, cache);
    changed!();
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: rpcKeys.mcpServersList() });

    const status: McpStatusSnapshot = {
      state: "ready",
      checkedAt: 123,
      servers: [{ name: "local", state: "connected", tools: [] }],
      configErrors: [],
    };
    statusHandler!(status);
    expect(setQueryData).toHaveBeenCalledWith(rpcKeys.mcpServersStatus(), status);

    unbind();
    expect(offChanged).toHaveBeenCalledOnce();
    expect(offStatus).toHaveBeenCalledOnce();
  });
});

describe("status after a write (finding 10)", () => {
  it("marks the cached status as running on a server-change push", () => {
    let changed: (() => void) | undefined;
    const client = {
      onMcpServersChanged(handler: () => void) {
        changed = handler;
        return () => {};
      },
      onMcpServerStatusUpdate() {
        return () => {};
      },
    } as unknown as Pick<PiStudioClient, "onMcpServersChanged" | "onMcpServerStatusUpdate">;
    const ready: McpStatusSnapshot = {
      state: "ready",
      checkedAt: 123,
      servers: [{ name: "local", state: "connected", tools: [] }],
      configErrors: [],
    };
    let cached: McpStatusSnapshot | undefined = ready;
    const statusKey = JSON.stringify(rpcKeys.mcpServersStatus());
    const setQueryData = vi.fn((key: unknown, update: unknown) => {
      if (JSON.stringify(key) !== statusKey) return;
      cached =
        typeof update === "function"
          ? (update as (old: McpStatusSnapshot | undefined) => McpStatusSnapshot | undefined)(
              cached,
            )
          : (update as McpStatusSnapshot | undefined);
    });
    const cache = {
      invalidateQueries: vi.fn(),
      setQueryData,
    } as unknown as Pick<QueryClient, "invalidateQueries" | "setQueryData">;

    const unbind = bindMcpServerQueries(client, cache);
    changed!();

    expect(cached).toMatchObject({
      state: "running",
      servers: ready.servers,
    });
    // A server missing from that snapshot is Checking, not Unavailable.
    expect(
      mcpStatusChip(
        { ...list().servers![0]!, name: "fresh", command: "npx" },
        cached as McpStatusSnapshot,
      ),
    ).toEqual({ kind: "checking", label: "Checking…", variant: "muted" });
    unbind();
  });
});

describe("mcpStatusAfterWrite", () => {
  it("turns a finished snapshot into running and clears an unavailable reason", () => {
    const ready: McpStatusSnapshot = {
      state: "ready",
      checkedAt: 1,
      servers: [{ name: "local", state: "connected", tools: [] }],
      configErrors: [],
    };
    expect(mcpStatusAfterWrite(ready)).toMatchObject({ state: "running" });
    expect(mcpStatusAfterWrite({ ...ready, state: "none" })).toMatchObject({ state: "none" });
    expect(mcpStatusAfterWrite({ ...ready, state: "running" })).toMatchObject({ state: "running" });
    expect(mcpStatusAfterWrite(undefined)).toBeUndefined();
    const unavailable: McpStatusSnapshot = {
      state: "unavailable",
      reason: "timeout",
      servers: [],
      configErrors: [],
    };
    const next = mcpStatusAfterWrite(unavailable);
    expect(next?.state).toBe("running");
    expect(next).not.toHaveProperty("reason");
  });
});

describe("list view state", () => {
  it("treats absent autoEnableCodemode as Pi's default true", () => {
    expect(mcpAutoEnableCodemode(undefined)).toBe(true);
    expect(mcpAutoEnableCodemode(list())).toBe(true);
    expect(mcpAutoEnableCodemode(list({ autoEnableCodemode: false }))).toBe(false);
    expect(mcpAutoEnableCodemode(list({ autoEnableCodemode: true }))).toBe(true);
  });

  it("recognizes only the config_unreadable domain answer as read-only", () => {
    expect(mcpConfigUnreadable(undefined)).toBe(false);
    expect(mcpConfigUnreadable(list())).toBe(false);
    expect(mcpConfigUnreadable(list({ ok: false, error: "write_failed" }))).toBe(false);
    expect(mcpConfigUnreadable(list({ ok: false, error: "config_unreadable" }))).toBe(true);
  });

  it("replaces mutation rows without dropping paths, options or the banner", () => {
    const current = list({ autoEnableCodemode: false, builtinDisabled: true });
    const answer: McpServersPatchResponse = {
      type: "mcp_servers_patch_response",
      requestId: "patch-1",
      ok: true,
      servers: [
        {
          name: "local",
          entryHash: "new",
          transport: "stdio",
          valid: true,
          enabled: false,
          command: "node",
        },
      ],
    };
    const next = mcpListAfterMutation(current, answer);
    expect(next.servers).toBe(answer.servers);
    expect(next.configPath).toBe("/agent/mcp.json");
    expect(next.logPath).toBe("/agent/mcp.log");
    expect(next.autoEnableCodemode).toBe(false);
    expect(next.builtinDisabled).toBe(true);
    expect(current.servers?.[0]?.entryHash).toBe("old");
  });

  it("applies explicit options and removes the key when the answer omits it", () => {
    const off = mcpListAfterOptions(list(), {
      type: "mcp_servers_set_options_response",
      requestId: "options-1",
      ok: true,
      autoEnableCodemode: false,
    });
    expect(off.autoEnableCodemode).toBe(false);
    const cleared = mcpListAfterOptions(off, {
      type: "mcp_servers_set_options_response",
      requestId: "options-2",
      ok: true,
    });
    expect(cleared.autoEnableCodemode).toBeUndefined();
    expect(mcpAutoEnableCodemode(cleared)).toBe(true);
  });
});

describe("form/import writes (task-003)", () => {
  it("closes a form or import dialog on a write and on stale, keeps it open on other refusals", () => {
    expect(mcpWriteDialogCloses("written")).toBe(true);
    expect(mcpWriteDialogCloses("stale")).toBe(true);
    expect(mcpWriteDialogCloses("failed")).toBe(false);
  });

  it("builds the save and import toast texts", () => {
    expect(mcpSavedToastText("local")).toBe("Saved MCP server “local”.");
    expect(mcpImportedToastText(1)).toBe("Imported 1 MCP server.");
    expect(mcpImportedToastText(3)).toBe("Imported 3 MCP servers.");
  });

  it("replaces rows from a save or import answer without dropping path fields", () => {
    const answer: McpServersPatchResponse = {
      type: "mcp_servers_save_response",
      requestId: "save-1",
      ok: true,
      servers: [
        {
          name: "fresh",
          entryHash: "new",
          transport: "stdio",
          valid: true,
          enabled: true,
          command: "npx",
        },
      ],
    } as unknown as McpServersPatchResponse;
    const next = mcpListAfterMutation(list(), answer);
    expect(next.servers).toBe(answer.servers);
    expect(next.configPath).toBe("/agent/mcp.json");
  });
});

describe("mcpRefusalDecision", () => {
  it("marks stale for toast + re-list handling", () => {
    expect(mcpRefusalDecision({ error: "stale" })).toEqual({
      stale: true,
      text: "This server changed on disk since it was listed. Reload and try again.",
    });
  });

  it("keeps other domain refusals inline and preserves the daemon's detail", () => {
    expect(mcpRefusalDecision({ error: "sign_out_failed" }).stale).toBe(false);
    expect(mcpRefusalDecision({ error: "invalid", message: "bad url" })).toEqual({
      stale: false,
      text: "bad url",
    });
  });
});

describe("handleMcpRefusal", () => {
  it("toasts the stale text and re-lists instead of showing an inline error", () => {
    const effects = {
      showStaleToast: vi.fn(),
      relist: vi.fn(),
      showInline: vi.fn(),
    };
    expect(handleMcpRefusal({ error: "stale" }, effects)).toBe("stale");
    expect(effects.showStaleToast).toHaveBeenCalledWith(
      "This server changed on disk since it was listed. Reload and try again.",
    );
    expect(effects.relist).toHaveBeenCalledOnce();
    expect(effects.showInline).not.toHaveBeenCalled();
  });

  it("shows every other refusal inline without a toast or a re-list", () => {
    const effects = {
      showStaleToast: vi.fn(),
      relist: vi.fn(),
      showInline: vi.fn(),
    };
    expect(handleMcpRefusal({ error: "config_unreadable" }, effects)).toBe("failure");
    expect(effects.showInline).toHaveBeenCalledWith(
      "mcp.json can't be read; fix it before changing servers.",
    );
    expect(effects.showStaleToast).not.toHaveBeenCalled();
    expect(effects.relist).not.toHaveBeenCalled();
  });
});
