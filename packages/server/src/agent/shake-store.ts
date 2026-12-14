import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { Logger } from "../logging/logger.js";

/**
 * Where context shake keeps the originals it replaced (swe/features/context-shake.md D5, § Limits): the daemon
 * writes them (manual shake) and names the folder for the built-in extension (automatic shake, through
 * `PI_STUDIO_SHAKE_DIR`, the folder of every agent's spill files; the extension adds `PI_STUDIO_AGENT_ID`), so
 * launch code, deletion and the start-up sweep agree on one layout:
 *
 *   `<home>/shake/<agentId>/<shakeId>.log`   one text file per shake, one section per region
 *
 * The folder follows the figures rules: removed with its agent, orphans swept at start, kept while a fork's
 * record lists the agent as a source (`figureSources`, see `AgentManager.keepsFigures`).
 */

/** Environment variable of every Pi process: the folder holding every agent's spill files (`shakeDir(home)`). */
export const SHAKE_DIR_ENV = "PI_STUDIO_SHAKE_DIR";

/** Most bytes one agent's shake folder may hold; a shake that would pass it is refused. */
export const SHAKE_FOLDER_CAP_BYTES = 500 * 1024 * 1024;

/** The folder holding every agent's spill files. */
export function shakeDir(home: string): string {
  return join(home, "shake");
}

/** The folder holding one agent's spill files. */
export function agentShakeDir(home: string, agentId: string): string {
  return join(shakeDir(home), agentId);
}

/** One elided region of a shake: what the spill file keeps under its number. */
export interface ShakeSpillItem {
  /** Short description of the region (kind, tool name, arguments summary); the header reads `region N — <label>`. */
  label: string;
  /** The region's original text. */
  text: string;
}

/** Thrown by {@link writeSpill} when the agent's folder would pass {@link SHAKE_FOLDER_CAP_BYTES}. */
export class ShakeCapExceededError extends Error {
  readonly code = "cap_exceeded";
  constructor(
    readonly agentId: string,
    readonly usedBytes: number,
    readonly addedBytes: number,
  ) {
    super(
      `shake: saving the originals would take the folder past ${SHAKE_FOLDER_CAP_BYTES} bytes ` +
        `(${usedBytes} used, ${addedBytes} to add)`,
    );
    this.name = "ShakeCapExceededError";
  }
}

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** The spill file's text: one section per region, numbered from 1, in the order given. */
export function formatSpill(items: readonly ShakeSpillItem[]): string {
  return items
    .map((item, i) => `===== region ${i + 1} — ${item.label} =====\n${item.text}\n`)
    .join("\n");
}

/** Bytes of the regular files directly inside `dir` (0 when it does not exist). */
async function folderBytes(dir: string): Promise<number> {
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw err;
  }
  let total = 0;
  for (const name of names) {
    try {
      const info = await stat(join(dir, name));
      if (info.isFile()) total += info.size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
  return total;
}

/**
 * Saves one shake's originals and returns the absolute path of the file. The text goes to a temporary name and is
 * renamed into place, so a file under its final name is always complete before any `context_edit` names it.
 * Throws {@link ShakeCapExceededError} (nothing written) when the agent's folder would pass the cap.
 */
export async function writeSpill(
  home: string,
  agentId: string,
  shakeId: string,
  items: readonly ShakeSpillItem[],
): Promise<string> {
  if (shakeId === "" || basename(shakeId) !== shakeId || shakeId.startsWith(".")) {
    throw new Error(`shake: invalid shake id ${JSON.stringify(shakeId)}`);
  }
  const dir = agentShakeDir(home, agentId);
  const body = formatSpill(items);
  const added = Buffer.byteLength(body, "utf8");
  const used = await folderBytes(dir);
  if (used + added > SHAKE_FOLDER_CAP_BYTES) throw new ShakeCapExceededError(agentId, used, added);

  await mkdir(dir, { recursive: true });
  const finalPath = join(dir, `${shakeId}.log`);
  const tempPath = join(dir, `.${shakeId}.log.${process.pid}.tmp`);
  try {
    await writeFile(tempPath, body, { encoding: "utf8", mode: 0o600 });
    await rename(tempPath, finalPath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => undefined);
    throw err;
  }
  return finalPath;
}

/**
 * Removes one agent's shake folder (a deleted agent; archiving keeps it). A failure is logged and never thrown:
 * it must not stop the delete of the agent.
 */
export async function removeAgentShake(
  home: string,
  agentId: string,
  logger?: Pick<Logger, "warn">,
): Promise<void> {
  try {
    await rm(agentShakeDir(home, agentId), { recursive: true, force: true });
  } catch (err) {
    logger?.warn({ agentId, err: errorMessage(err) }, "shake: removing an agent's folder failed");
  }
}

/** What {@link sweepShake} needs from its caller. */
export interface ShakeSweepOptions {
  /** Whether a live or archived agent has this id or lists it as a source; asked per folder, at the moment of the removal. */
  hasAgent: (agentId: string) => boolean;
  /** True once the daemon is shutting down: the sweep stops before its next folder. */
  stopped?: () => boolean;
  logger?: Pick<Logger, "warn" | "info">;
}

/**
 * The start-up sweep: removes every entry of `<home>/shake` that no agent owns, one at a time. Run once per daemon
 * process, after the agents are loaded; a failure is logged and not tried again. Returns how many entries it removed.
 */
export async function sweepShake(home: string, options: ShakeSweepOptions): Promise<number> {
  const { hasAgent, stopped, logger } = options;
  let names: string[];
  try {
    names = await readdir(shakeDir(home));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
      logger?.warn({ err: errorMessage(err) }, "shake: listing the shake folder failed");
    }
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (stopped?.()) break;
    if (hasAgent(name)) continue;
    try {
      await rm(join(shakeDir(home), name), { recursive: true, force: true });
      removed++;
    } catch (err) {
      logger?.warn({ entry: name, err: errorMessage(err) }, "shake: removing an orphan failed");
    }
  }
  if (removed > 0)
    logger?.info({ removed }, "shake: removed folders of agents that no longer exist");
  return removed;
}
