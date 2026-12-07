import type {
  PiPackageInfo,
  PiPackagesInstallResponse,
  PiPackagesListResponse,
  PiPackagesRemoveResponse,
  PiPackagesSetEnabledResponse,
} from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import type { HandlerRegistry } from "../ws/router.js";
import type { ResourceService } from "./resource-service.js";

/**
 * `pi_packages_list_request`/`_install_request`/`_remove_request`/`_set_enabled_request` — Settings
 * → Extensions → Your packages (swe/features/extension-packs-settings.md § Your packages). Thin:
 * every decision (source parsing, the spawn, the on/off rewrite, the queue and lock, the re-list
 * and `skills_changed` broadcast) lives in `ResourceService`; this module checks the untyped
 * request and drops the skill list the Skills panel needs and this family does not.
 */

export interface PiPackagesRpcDeps {
  service: ResourceService;
  logger?: Logger;
}

interface ServiceAnswer {
  ok: boolean;
  error?: string;
  message?: string;
  stderr?: string;
  packages: PiPackageInfo[];
}

/** The service's answer without its `skills`, absent fields left out. */
function packagesAnswer({ ok, error, message, stderr, packages }: ServiceAnswer) {
  return {
    ok,
    packages,
    ...(error !== undefined ? { error } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(stderr !== undefined ? { stderr } : {}),
  };
}

export function registerPiPackagesHandlers(
  registry: HandlerRegistry,
  deps: PiPackagesRpcDeps,
): void {
  const { service, logger } = deps;

  async function malformed(type: string, expected: string, message: unknown) {
    logger?.warn({ message }, `${type}: rejecting malformed request`);
    const listed = await service.list();
    return { ok: false, error: `invalid request: expected ${expected}`, packages: listed.packages };
  }

  registry.register(
    "pi_packages_list_request",
    async (): Promise<Omit<PiPackagesListResponse, "requestId">> => {
      const result = await service.list();
      return { type: "pi_packages_list_response", ...packagesAnswer(result) };
    },
  );

  registry.register(
    "pi_packages_install_request",
    async (ctx): Promise<Omit<PiPackagesInstallResponse, "requestId">> => {
      const { source } = ctx.message;
      if (typeof source !== "string") {
        return {
          type: "pi_packages_install_response",
          ...(await malformed("pi_packages_install_request", "a string source", ctx.message)),
        };
      }
      const result = await service.installPackage(source);
      return { type: "pi_packages_install_response", ...packagesAnswer(result) };
    },
  );

  registry.register(
    "pi_packages_remove_request",
    async (ctx): Promise<Omit<PiPackagesRemoveResponse, "requestId">> => {
      const { source } = ctx.message;
      if (typeof source !== "string") {
        return {
          type: "pi_packages_remove_response",
          ...(await malformed("pi_packages_remove_request", "a string source", ctx.message)),
        };
      }
      const result = await service.removePackage(source);
      return { type: "pi_packages_remove_response", ...packagesAnswer(result) };
    },
  );

  registry.register(
    "pi_packages_set_enabled_request",
    async (ctx): Promise<Omit<PiPackagesSetEnabledResponse, "requestId">> => {
      const { source, enabled } = ctx.message;
      if (typeof source !== "string" || typeof enabled !== "boolean") {
        return {
          type: "pi_packages_set_enabled_response",
          ...(await malformed(
            "pi_packages_set_enabled_request",
            "a string source and a boolean enabled",
            ctx.message,
          )),
        };
      }
      const result = await service.setPackageEnabled(source, enabled);
      return { type: "pi_packages_set_enabled_response", ...packagesAnswer(result) };
    },
  );
}
