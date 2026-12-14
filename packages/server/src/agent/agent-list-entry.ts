import type { ManagedAgent } from "./agent-manager.js";
import { hasHistory } from "./agent-manager.js";

/**
 * One agent as `list_agents_response` lists it (and `agent_fork_response.payload.agent` carries for
 * a new fork). Live runtime info wins over the pinned config.
 */
export function agentListEntry(m: ManagedAgent): Record<string, unknown> {
  return {
    agentId: m.record.id,
    status: m.record.lastStatus,
    title: m.record.labels?.["title"] ?? m.record.title ?? undefined,
    cwd: m.record.cwd,
    labels: m.record.labels ?? {},
    lastActivity: new Date(m.record.updatedAt).getTime(),
    hasHistory: hasHistory(m.record),
    provider: m.record.provider,
    model: m.session?.getRuntimeInfo().model ?? m.record.config?.model,
    modelProvider: m.record.config?.modelProvider,
    thinkingLevel: m.session?.getRuntimeInfo().thinkingLevel ?? m.record.config?.thinkingOptionId,
  };
}
