/**
 * An agent as the daemon lists it (`list_agents_request` and `agent_fork_response.payload.agent`
 * carry the same entry) turned into the session the workbench holds for it. The one mapping behind
 * both ways an agent becomes a session without being created here: the connect-time restore
 * (`hooks/use-session-restore.ts`) and a fork's new session (`features/chat/fork-result.ts`).
 */

import type { AgentListEntry, AgentStatus } from "@av-pi-studio/protocol";
import type { SessionEntry } from "../../stores/session-store.js";
import { EMPTY_WINDOW } from "../../timeline/window.js";

export interface RestoredAgent {
  agentId: string;
  status?: string;
  cwd?: string;
  title?: string;
  lastActivity?: number;
  /** Live model (sprint-042), sourced server-side from the attached session's runtime info when
   * one exists, else the persisted `record.config?.model` (deferred draft or daemon restart —
   * see `list_agents_request` in `daemon/bootstrap.ts`/`dev-bootstrap.ts`). */
  model?: string;
  /** The model's OWN underlying LLM provider (e.g. `"anthropic"`) — always sourced from
   * `record.config?.modelProvider` (no live-session override exists for this field; a session's
   * `getRuntimeInfo().provider` is the pi-studio `AgentClient` id, a different namespace — see
   * `provider-contract.ts` `ProviderRuntimeInfo`). REQUIRED to call `setModel` again after a
   * restore without falling into `handleSelectModel`'s `if (!modelProvider) return` no-op. */
  modelProvider?: string;
  /** Effective thinking level (sprint-070) — live when a session is attached, else the pinned
   * `record.config.thinkingOptionId` (daemon `list_agents` projection). */
  thinkingLevel?: string;
  provider?: string;
  /** The agent's labels; the science step's temporary agent is told by one (`science-agents.ts`). */
  labels?: Record<string, string>;
  /** Whether the agent has a conversation (it accepted a prompt, or Pi holds a session for it): says
   * "not an empty draft" without fetching the timeline. */
  hasHistory: boolean;
}

/** The session id of an agent restored or forked into this client. */
export function sessionIdOfAgent(agentId: string): string {
  return `s-${agentId.slice(0, 12)}`;
}

/**
 * The session for a listed agent, with an unloaded timeline: its history is fetched when a chat tab
 * for it mounts.
 *
 * A never-used draft (eager materialization, `materialize.ts`) has no server-persisted title (only
 * an explicit rename — `SessionContextMenu.tsx` — ever sets one) and no messages to derive one from;
 * default it to "New chat", matching a freshly `createSession`-created entry, instead of falling
 * through to the cwd basename.
 */
export function sessionEntryOfAgent(agent: RestoredAgent): SessionEntry {
  return {
    id: sessionIdOfAgent(agent.agentId),
    agentId: agent.agentId,
    title:
      agent.title || (agent.hasHistory ? agent.cwd?.split("/").pop() : "New chat") || "Restored",
    status: (agent.status as AgentStatus | undefined) ?? "idle",
    cwd: agent.cwd || "~",
    timeline: EMPTY_WINDOW,
    hasHistory: agent.hasHistory,
    model: agent.model,
    modelProvider: agent.modelProvider,
    thinkingLevel: agent.thinkingLevel,
  };
}

function stringField(entry: AgentListEntry, key: string): string | undefined {
  const value = entry[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * The agent of an `agent_fork_response` entry. The protocol types the entry loosely (an `agentId` plus
 * whatever the list projection carries), so every field is read defensively; `null` for an entry
 * with no agent id.
 */
export function restoredAgentOfEntry(entry: AgentListEntry): RestoredAgent | null {
  const agentId = entry.agentId;
  if (!agentId) return null;
  const lastActivity = entry["lastActivity"];
  return {
    agentId,
    status: stringField(entry, "status"),
    cwd: stringField(entry, "cwd"),
    title: stringField(entry, "title"),
    lastActivity: typeof lastActivity === "number" ? lastActivity : undefined,
    model: stringField(entry, "model"),
    modelProvider: stringField(entry, "modelProvider"),
    thinkingLevel: stringField(entry, "thinkingLevel"),
    provider: stringField(entry, "provider"),
    hasHistory: entry["hasHistory"] === true,
  };
}
