import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import type { Logger } from "../logging/logger.js";

/**
 * Where `show_figure` keeps its snapshots (swe/features/timeline-figures.md § Daemon): path helpers only.
 * The built-in extension (`providers/pi/builtin-extensions/figures.ts`) writes the files; this module names the
 * folders and the two environment variables that tell it where it is, so the daemon's launch code and its
 * deletion and sweep code agree on one layout (the folders are made by the extension, removed here):
 *
 *   `<home>/figures/<agentId>/<sha256>.<ext>`   an image snapshot or a script snapshot
 */

/** Environment variable of every Pi process: the figures folder (`figuresDir(home)`). */
export const FIGURES_DIR_ENV = "PI_STUDIO_FIGURES_DIR";

/** Environment variable of one session's Pi process: the agent's id. */
export const FIGURES_AGENT_ID_ENV = "PI_STUDIO_AGENT_ID";

/** The folder holding every agent's figures. */
export function figuresDir(home: string): string {
  return join(home, "figures");
}

/** The folder holding one agent's figures. */
export function agentFiguresDir(home: string, agentId: string): string {
  return join(figuresDir(home), agentId);
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Removes one agent's figures folder (a deleted agent; archiving keeps it). A failure is logged and never
 * thrown: it must not stop the delete of the agent.
 */
export async function removeAgentFigures(
  home: string,
  agentId: string,
  logger?: Pick<Logger, "warn">,
): Promise<void> {
  try {
    await rm(agentFiguresDir(home, agentId), { recursive: true, force: true });
  } catch (err) {
    logger?.warn(
      { agentId, err: errorMessage(err) },
      "figures: removing an agent's figures failed",
    );
  }
}

/** What {@link sweepFigures} needs from its caller. */
export interface FigureSweepOptions {
  /** Whether a live or archived agent has this id or lists it as a figure source; asked per folder, at the moment of the removal. */
  hasAgent: (agentId: string) => boolean;
  /** True once the daemon is shutting down: the sweep stops before its next folder. */
  stopped?: () => boolean;
  logger?: Pick<Logger, "warn" | "info">;
}

/**
 * The start-up sweep (swe/features/timeline-figures.md L10): removes every entry of `<home>/figures` that no agent
 * owns, one at a time, through the event loop's asynchronous file calls. Run once per daemon process, after the daemon
 * is listening and the agents are loaded (an empty agent list would otherwise read as "no agent owns anything");
 * a failure, of the listing or of one entry, is logged and not tried again. Returns how many entries it removed.
 */
export async function sweepFigures(home: string, options: FigureSweepOptions): Promise<number> {
  const { hasAgent, stopped, logger } = options;
  let names: string[];
  try {
    names = await readdir(figuresDir(home));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      logger?.warn({ err: errorMessage(err) }, "figures: listing the figures folder failed");
    }
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (stopped?.()) break;
    if (hasAgent(name)) continue;
    try {
      await rm(join(figuresDir(home), name), { recursive: true, force: true });
      removed++;
    } catch (err) {
      logger?.warn({ entry: name, err: errorMessage(err) }, "figures: removing an orphan failed");
    }
  }
  if (removed > 0)
    logger?.info({ removed }, "figures: removed folders of agents that no longer exist");
  return removed;
}
