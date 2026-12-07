/**
 * The decisions about the science step's temporary agent (`swe/features/desktop-onboarding.md` S6,
 * S7; grill D29), as pure functions over data: the label that marks the agent, which listed agents
 * are leftovers to delete, which are hidden from the sessions UI, and whether the run's dialogs were
 * dismissed. The runner (`science-work-store.ts`), the leftover cleanup (`science-leftovers.ts`) and
 * the session restore read them; nothing here touches a store or the network.
 */

import { type AgentUiResolvedEntry } from "@av-pi-studio/client";

/** The label the temporary agent is created with: how a leftover is told from a user's agent. */
export const SCIENCE_AGENT_LABEL = {
  key: "pi-studio.purpose",
  value: "onboarding-science",
} as const;

/** What these functions read of an entry of the daemon's agent list (`list_agents_request`). */
export interface ListedAgent {
  agentId: string;
  labels?: Record<string, string>;
}

/** Whether the agent is a science step's temporary agent. */
export function isScienceAgent(agent: Pick<ListedAgent, "labels">): boolean {
  return agent.labels?.[SCIENCE_AGENT_LABEL.key] === SCIENCE_AGENT_LABEL.value;
}

/** The agents a sessions list or picker may show: everything but the temporary agents. */
export function withoutScienceAgents<T extends Pick<ListedAgent, "labels">>(
  agents: readonly T[],
): T[] {
  return agents.filter((agent) => !isScienceAgent(agent));
}

/**
 * The temporary agents to delete on a connection open: the labelled ones other than the one a
 * running step owns (`runningId`, `null` when no step runs).
 */
export function leftoverScienceAgents<T extends ListedAgent>(
  agents: readonly T[],
  runningId: string | null,
): T[] {
  return agents.filter((agent) => isScienceAgent(agent) && agent.agentId !== runningId);
}

/**
 * Whether the run's resolved dialogs include a dismissal, which molagent takes as an empty answer
 * and writes nothing for (S6): one that ended any other way than an answer (declined, expired,
 * aborted), or a `select`/`confirm` this client submitted as a cancellation (the card's Esc sends
 * `{ cancelled: true }`, so the retained answer holds no value). An `input` answer is never retained
 * by the SDK, so a cancelled `input` reads as an answer.
 */
export function wasDismissed(resolved: readonly AgentUiResolvedEntry[]): boolean {
  return resolved.some((entry) => {
    if (entry.reason !== "answered") return true;
    const answer = entry.answer;
    return answer !== undefined && answer.value === undefined && answer.confirmed === undefined;
  });
}
