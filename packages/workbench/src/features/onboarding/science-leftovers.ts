/**
 * Deletes the science step's temporary agents a closed window or a quit left behind
 * (`swe/features/desktop-onboarding.md` S7; grill D29): the daemon's agents carrying the step's
 * label, except the one a running step owns. `use-science-leftovers.ts` calls it on each connection
 * open, from the onboarding and from the shell. A failure is logged, never shown: the next open asks
 * again.
 */

import { type PiStudioAgentActions, type PiStudioClient } from "@av-pi-studio/client";
import { type ListedAgent, leftoverScienceAgents } from "./science-agents.js";
import { useScienceWorkStore } from "./science-work-store.js";

/** The calls the cleanup makes; `PiStudioClient` satisfies it. */
export interface LeftoverClient {
  agent(agentId: string): Pick<PiStudioAgentActions, "delete">;
  connection: Pick<PiStudioClient["connection"], "request">;
}

export async function deleteScienceLeftovers(client: LeftoverClient): Promise<void> {
  let agents: ListedAgent[];
  try {
    const answer = await client.connection.request<{ agents?: ListedAgent[] }>(
      "list_agents_request",
      { all: false },
    );
    agents = answer.agents ?? [];
  } catch (error) {
    console.warn("science onboarding: listing agents for leftovers failed", error);
    return;
  }

  // Read after the list: a step that started while it was on its way owns an agent it shows.
  const { phase, agentId } = useScienceWorkStore.getState();
  const running = phase === "starting" || phase === "asking" || phase === "ending";
  // A run that has not got its agent's id yet may own any agent of the list.
  if (running && agentId === null) return;
  for (const leftover of leftoverScienceAgents(agents, running ? agentId : null)) {
    try {
      await client.agent(leftover.agentId).delete();
    } catch (error) {
      console.warn(`science onboarding: deleting leftover agent ${leftover.agentId} failed`, error);
    }
  }
}
