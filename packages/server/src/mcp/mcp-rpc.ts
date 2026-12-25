import {
  mcpImportIssuesReason,
  mcpIssueReason,
  mcpServersImportRequestSchema,
  mcpServersPatchRequestSchema,
  mcpServersRemoveRequestSchema,
  mcpServersSaveRequestSchema,
  mcpServersSetOptionsRequestSchema,
  mcpServersSignOutRequestSchema,
  mcpServersStatusRequestSchema,
  type McpServersImportResponse,
  type McpServersListResponse,
  type McpServersPatchResponse,
  type McpServersRemoveResponse,
  type McpServersSaveResponse,
  type McpServersSetOptionsResponse,
  type McpServersSignOutResponse,
  type McpServersStatusResponse,
} from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { McpMutationAnswer, McpServersService } from "./mcp-service.js";

/**
 * The eight `mcp_servers_*` request handlers (features/mcp-servers.md § Wire, P1). Thin: every
 * decision lives in {@link McpServersService}; this module validates the untyped request with the
 * protocol mirror and shapes the domain answer.
 *
 * A malformed request answers `{ok:false, error:"invalid", message}` — never an `rpc_error`.
 * Request bodies are never logged (they can carry `env`/`headers` secrets).
 */

export interface McpServersRpcDeps {
  service: McpServersService;
  logger?: Logger;
}

/** The shared domain-answer fields of save/patch/remove/import responses. */
function mutationFields(result: McpMutationAnswer) {
  return {
    ok: result.ok,
    ...(result.error !== undefined ? { error: result.error } : {}),
    ...(result.message !== undefined ? { message: result.message } : {}),
    ...(result.servers !== undefined ? { servers: result.servers } : {}),
  };
}

function invalidAnswer<T extends string>(type: T, reason: string, logger: Logger | undefined) {
  logger?.warn({ type }, "mcp_servers: rejecting malformed request");
  return { type, ok: false as const, error: "invalid", message: reason };
}

export function registerMcpServersHandlers(
  registry: HandlerRegistry,
  deps: McpServersRpcDeps,
): void {
  const { service, logger } = deps;

  registry.register(
    "mcp_servers_list_request",
    async (): Promise<Omit<McpServersListResponse, "requestId">> => {
      const result = await service.list();
      return { type: "mcp_servers_list_response", ...result };
    },
  );

  registry.register(
    "mcp_servers_save_request",
    async (ctx): Promise<Omit<McpServersSaveResponse, "requestId">> => {
      const parsed = mcpServersSaveRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer("mcp_servers_save_response", mcpIssueReason(parsed.error), logger);
      }
      const request = parsed.data;
      const result = await service.save({
        name: request.name,
        mode: request.mode,
        entry: request.entry,
        expectedHash: request.expectedHash,
        keepSecrets: request.keepSecrets,
      });
      return { type: "mcp_servers_save_response", ...mutationFields(result) };
    },
  );

  registry.register(
    "mcp_servers_patch_request",
    async (ctx): Promise<Omit<McpServersPatchResponse, "requestId">> => {
      const parsed = mcpServersPatchRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer("mcp_servers_patch_response", mcpIssueReason(parsed.error), logger);
      }
      const request = parsed.data;
      const result = await service.patch({
        name: request.name,
        expectedHash: request.expectedHash,
        enabled: request.enabled,
        exposure: request.exposure,
      });
      return { type: "mcp_servers_patch_response", ...mutationFields(result) };
    },
  );

  registry.register(
    "mcp_servers_remove_request",
    async (ctx): Promise<Omit<McpServersRemoveResponse, "requestId">> => {
      const parsed = mcpServersRemoveRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer("mcp_servers_remove_response", mcpIssueReason(parsed.error), logger);
      }
      const request = parsed.data;
      const result = await service.remove({
        name: request.name,
        expectedHash: request.expectedHash,
        signOut: request.signOut,
      });
      return { type: "mcp_servers_remove_response", ...mutationFields(result) };
    },
  );

  registry.register(
    "mcp_servers_import_request",
    async (ctx): Promise<Omit<McpServersImportResponse, "requestId">> => {
      // Zod's record parsing drops an own `__proto__` entry silently (it becomes the prototype),
      // so refuse it on the raw message before the schema can hide it.
      const rawServers = ctx.message.servers;
      if (
        typeof rawServers === "object" &&
        rawServers !== null &&
        !Array.isArray(rawServers) &&
        Object.hasOwn(rawServers, "__proto__")
      ) {
        return invalidAnswer(
          "mcp_servers_import_response",
          'invalid entries: __proto__ (the name "__proto__" is not allowed)',
          logger,
        );
      }
      const parsed = mcpServersImportRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        // Every bad entry is named, not just the first (features/mcp-servers.md § import).
        return invalidAnswer(
          "mcp_servers_import_response",
          mcpImportIssuesReason(parsed.error, rawServers),
          logger,
        );
      }
      const request = parsed.data;
      const result = await service.importServers({
        servers: request.servers,
        replace: request.replace,
      });
      return { type: "mcp_servers_import_response", ...mutationFields(result) };
    },
  );

  registry.register(
    "mcp_servers_set_options_request",
    async (ctx): Promise<Omit<McpServersSetOptionsResponse, "requestId">> => {
      const parsed = mcpServersSetOptionsRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer(
          "mcp_servers_set_options_response",
          mcpIssueReason(parsed.error),
          logger,
        );
      }
      const result = await service.setOptions(parsed.data.autoEnableCodemode);
      return {
        type: "mcp_servers_set_options_response",
        ok: result.ok,
        ...(result.error !== undefined ? { error: result.error } : {}),
        ...(result.message !== undefined ? { message: result.message } : {}),
        ...(result.autoEnableCodemode !== undefined
          ? { autoEnableCodemode: result.autoEnableCodemode }
          : {}),
      };
    },
  );

  registry.register(
    "mcp_servers_sign_out_request",
    async (ctx): Promise<Omit<McpServersSignOutResponse, "requestId">> => {
      const parsed = mcpServersSignOutRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer("mcp_servers_sign_out_response", mcpIssueReason(parsed.error), logger);
      }
      const result = await service.signOut(parsed.data.name);
      return {
        type: "mcp_servers_sign_out_response",
        ok: result.ok,
        ...(result.error !== undefined ? { error: result.error } : {}),
        ...(result.message !== undefined ? { message: result.message } : {}),
      };
    },
  );

  registry.register(
    "mcp_servers_status_request",
    async (ctx): Promise<Omit<McpServersStatusResponse, "requestId">> => {
      const parsed = mcpServersStatusRequestSchema.safeParse(ctx.message);
      if (!parsed.success) {
        return invalidAnswer("mcp_servers_status_response", mcpIssueReason(parsed.error), logger);
      }
      const status = await service.status({ refresh: parsed.data.refresh });
      return { type: "mcp_servers_status_response", ok: true, status };
    },
  );
}
