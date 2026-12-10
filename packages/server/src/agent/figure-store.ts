import { join } from "node:path";

/**
 * Where `show_figure` keeps its snapshots (swe/features/timeline-figures.md § Daemon): path helpers only.
 * The built-in extension (`providers/pi/builtin-extensions/figures.ts`) writes the files; this module names the
 * folders and the two environment variables that tell it where it is, so the daemon's launch code and its
 * deletion and sweep code agree on one layout:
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
