/**
 * The science step's run, held outside the onboarding (`swe/features/desktop-onboarding.md` S5–S7, S9;
 * grill D28, D29): `/molagent:onboarding` runs in a temporary agent, the step shows that agent's
 * dialogs (`useAgentUiPending(agentId)`, the workbench's `AskCard`), and the outcome says how it
 * went. A module-level store like `pack-install-store.ts`, reset at the start of each run; it imports
 * nothing of the onboarding's own store.
 *
 * What the wire does (seen live 2026-12-06): `createAgent` answers at once with a deferred draft,
 * `listCommands` spawns Pi and lists the commands, `send` answers at acceptance, and the run ends at
 * the agent's first `agent_update` `idle` (or `error`) after that. The agent is deleted when the run
 * ends, in every outcome; a delete that fails is logged only (a leftover is deleted on the next
 * connection open: `science-leftovers.ts`).
 *
 * A dropped connection does not end the step (S9): the agent-UI controller resyncs the pending
 * dialogs on reconnect, and on each reopen the store reads the daemon's agent list once, so a run
 * that ended while the link was down is not waited for forever, and an agent that no longer exists
 * ends the run as `failed`.
 */

import {
  type DaemonClient,
  type PiStudioAgentActions,
  type PiStudioClient,
  resolvedForAgent,
  settledByListing,
  settledByMessage,
} from "@av-pi-studio/client";
import { create } from "zustand";
import { useAgentUiStore } from "../agent-ui/agent-ui-store.js";
import { type ScienceOutcome } from "./onboarding-flow.js";
import { SCIENCE_AGENT_LABEL, wasDismissed } from "./science-agents.js";

export { SCIENCE_AGENT_LABEL };

/** The command molagent registers, as `listCommands` names it. */
export const SCIENCE_COMMAND = "molagent:onboarding";

/** The calls the store makes; `PiStudioClient` satisfies it. */
export interface ScienceClient {
  createAgent: PiStudioClient["createAgent"];
  agent(agentId: string): Pick<PiStudioAgentActions, "delete" | "listCommands" | "send">;
  connection: Pick<DaemonClient, "onSessionMessage" | "onStateChange" | "request">;
}

/** `idle`: no run yet. Then `starting` (create, list), `asking` (the command runs), `ending` (delete). */
export type SciencePhase = "idle" | "starting" | "asking" | "ending" | "ended";

export interface ScienceWorkState {
  phase: SciencePhase;
  /** The temporary agent, once created; the step reads its dialogs by this id. */
  agentId: string | null;
  /** Set with `phase: "ended"`. */
  outcome: ScienceOutcome | null;
  /**
   * Runs the command in a temporary agent in `homeDir` and settles when the agent is deleted;
   * `outcome` says how it went. Ignored while a run is in progress.
   */
  run(client: ScienceClient, homeDir: string): Promise<void>;
  /** Forgets the run. A run still going deletes its agent and reports nothing. */
  reset(): void;
}

const INITIAL = { phase: "idle", agentId: null, outcome: null } as const;

/** Bumped by `reset`: a run of an earlier generation writes no state. */
let generation = 0;
/** Ends the wait of the run in progress (a `reset` mid-run). */
let abortWait: (() => void) | null = null;

/** The run ended with `outcome`, or the agent's `status`/listing says it settled. */
type Settled = "idle" | "error" | "closed";

export const useScienceWorkStore = create<ScienceWorkState>()((set, get) => {
  async function execute(client: ScienceClient, homeDir: string, mine: number): Promise<void> {
    const live = (): boolean => mine === generation;
    let agentId: string | null = null;
    let outcome: ScienceOutcome;
    try {
      agentId = (
        await client.createAgent({
          config: { provider: "pi", cwd: homeDir },
          labels: { [SCIENCE_AGENT_LABEL.key]: SCIENCE_AGENT_LABEL.value },
        })
      ).agentId;
      if (live()) set({ agentId });
      outcome = await runCommand(client, agentId, live);
    } catch {
      outcome = "failed";
    }

    if (live()) set({ phase: "ending" });
    if (agentId !== null) {
      try {
        await client.agent(agentId).delete();
      } catch (error) {
        console.warn(`science onboarding: deleting agent ${agentId} failed`, error);
      }
    }
    if (live()) set({ phase: "ended", outcome });
  }

  /** Lists the commands, sends the command and waits for the run's end. Throws on a rejection. */
  async function runCommand(
    client: ScienceClient,
    agentId: string,
    live: () => boolean,
  ): Promise<ScienceOutcome> {
    const agent = client.agent(agentId);
    const { commands } = await agent.listCommands();
    if (!live()) return "failed";
    if (!commands.some((command) => command.name === SCIENCE_COMMAND)) return "unavailable";

    await agent.send(`/${SCIENCE_COMMAND}`);
    // A reset mid-run: nothing waits for the end, the agent is only deleted.
    if (!live()) return "failed";
    set({ phase: "asking" });
    const settled = await waitForEnd(client, agentId);
    if (settled !== "idle") return "failed";
    const resolved = resolvedForAgent(useAgentUiStore.getState().uiState, agentId);
    return wasDismissed(resolved) ? "dismissed" : "answered";
  }

  return {
    ...INITIAL,

    run(client, homeDir) {
      const { phase } = get();
      if (phase === "starting" || phase === "asking" || phase === "ending")
        return Promise.resolve();
      generation += 1;
      set({ ...INITIAL, phase: "starting" });
      return execute(client, homeDir, generation);
    },

    reset() {
      generation += 1;
      abortWait?.();
      set({ ...INITIAL });
    },
  };
});

/**
 * Resolves when the agent settles: its `agent_update` (`idle`, `error`), its archive or delete
 * notice, or, after a reconnect, what the daemon's list says of it. Called once `send` has answered,
 * when the agent is `running`, so the first settle is the run's end. No time limit (S3). A `reset`
 * resolves it as `closed`.
 */
function waitForEnd(client: ScienceClient, agentId: string): Promise<Settled> {
  const { connection } = client;
  const { promise, resolve } = Promise.withResolvers<Settled>();
  const cleanups: Array<() => void> = [];
  const settle = (status: Settled): void => {
    abortWait = null;
    for (const cleanup of cleanups) cleanup();
    resolve(status);
  };
  abortWait = () => settle("closed");
  cleanups.push(
    connection.onSessionMessage((message) => {
      const status = settledByMessage(agentId, message);
      if (status !== null) settle(status);
    }),
    connection.onStateChange((state) => {
      if (state !== "open") return;
      void connection
        .request<{ agents?: Array<{ agentId: string; status?: string }> }>("list_agents_request", {
          all: false,
        })
        .then((answer) => {
          const status = settledByListing(agentId, answer.agents ?? []);
          if (status !== null) settle(status);
        })
        // Another reopen asks again; nothing to decide on a failed read.
        .catch(() => undefined);
    }),
  );
  return promise;
}
