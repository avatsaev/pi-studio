import {
  contextCompactionSettingsPatchSchema,
  type ContextSettingsResponse,
} from "@av-pi-studio/protocol";

import type { Logger } from "../logging/logger.js";
import { HandlerRegistry, RpcError } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import {
  applyContextSettingsPatch,
  loadContextSettings,
  saveContextSettings,
} from "./context-settings-state.js";

/** `context_settings_request` / `context_settings_set_request` RPCs + the `context_settings_update`
 *  broadcast. Decisions (defaults, merge, file format) live in `context-settings-state.ts`. */

export interface ContextSettingsRpcDeps {
  home: string;
  broadcast: (sessions: Iterable<Session>, message: unknown) => void;
  getActiveSessions: () => Iterable<Session>;
  logger: Logger;
}

type Reply = Omit<ContextSettingsResponse, "requestId">;

export function registerContextSettingsHandlers(
  registry: HandlerRegistry,
  deps: ContextSettingsRpcDeps,
): void {
  const { home, broadcast, getActiveSessions, logger } = deps;

  // Serializes read-modify-write so two concurrent partial patches never lose one another's field.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  registry.register("context_settings_request", async (): Promise<Reply> => {
    const compaction = await loadContextSettings(home, logger);
    return { type: "context_settings_response", payload: { compaction } };
  });

  registry.register("context_settings_set_request", async (ctx): Promise<Reply> => {
    const parsed = contextCompactionSettingsPatchSchema.safeParse(ctx.message.compaction);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue?.path.join(".") || "compaction";
      throw new RpcError("invalid", `invalid context settings: ${where}: ${issue?.message ?? ""}`);
    }
    const compaction = await enqueue(async () => {
      const next = applyContextSettingsPatch(await loadContextSettings(home, logger), parsed.data);
      await saveContextSettings(home, next);
      return next;
    });
    // Broadcast before answering, including the caller (same ordering as viewer settings).
    broadcast(getActiveSessions(), { type: "context_settings_update", compaction });
    return { type: "context_settings_response", payload: { compaction } };
  });
}
