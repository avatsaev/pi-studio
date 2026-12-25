import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  estimateTokens,
  SettingsManager,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";

import { AUTO_PRESET, planShake, projectBranch } from "./shake/index.js";

/**
 * Built-in automatic context maintenance (swe/features/context-shake.md § Automatic maintenance). Pi loads this
 * file on its own beside `figures.js`, so it may import only Node built-ins, what Pi supplies to extensions and
 * the `./shake/*` modules; it must never import workspace packages.
 *
 * With the daemon-wide Context settings it: shakes at the turn that crosses the trigger, asks for one summary
 * when the run settles if shake did not get under the recovery band, and holds back Pi's own threshold
 * compaction when the settings say it should not run (Auto-Compact off, or context still under the trigger).
 * Pi's overflow recovery and a manual `/compact` are never touched.
 *
 * It also registers two hidden daemon commands:
 *
 * - {@link RELOAD_COMMAND} (swe/features/mcp-servers.md § Applying changes to agents): the daemon sends it to a
 *   live process whose MCP config changed, and `ctx.reload()` makes Pi re-read its resources (MCP config
 *   included) without a restart. Pi acks the command only after `ctx.reload()` has finished, so the ack is
 *   the "done" signal.
 * - {@link REFRESH_MODELS_COMMAND} (swe/features/model-list-refresh.md): Pi reads `models.json` and the
 *   credentials once per process, and has no RPC to read them again, so the daemon sends this command to a
 *   live process whose files changed. Pi acks an extension command once its handler has run, so the next
 *   `get_available_models` already answers from the new files.
 */

/** Daemon-set variables: the settings file, the folder of every agent's spill files, and this agent's id. */
export const CONTEXT_SETTINGS_ENV = "PI_STUDIO_CONTEXT_SETTINGS";
export const SHAKE_DIR_ENV = "PI_STUDIO_SHAKE_DIR";
export const AGENT_ID_ENV = "PI_STUDIO_AGENT_ID";

/** Custom session entry an automatic shake writes last; the daemon maps it to the timeline divider. */
export const SHAKE_MARKER_TYPE = "pi-studio-shake";
/** `ctx.ui.setStatus` key the daemon watches to tell a cancelled threshold compaction from a real one. */
export const MAINTENANCE_STATUS_KEY = "pi-studio-maintenance";
export const STATUS_CANCEL = "cancel";
export const STATUS_PROCEED = "proceed";
/** Hidden command that re-reads `models.json` and the credentials (the daemon's copy: `providers/pi/agent.ts`). */
export const REFRESH_MODELS_COMMAND = "pi-studio-refresh-models";
/** Hidden command that makes the live process re-read its resources — MCP config included
 *  (swe/features/mcp-servers.md § Applying changes to agents; the daemon's copy: `providers/pi/agent.ts`).
 *  Pi acks the command only after `ctx.reload()` has finished, so the ack is the "done" signal. */
export const RELOAD_COMMAND = "pi-studio-reload";

/** Most bytes one agent's spill folder may hold (the daemon's `SHAKE_FOLDER_CAP_BYTES`). */
export const SPILL_FOLDER_CAP_BYTES = 500 * 1024 * 1024;
/** Pi's `compaction.reserveTokens` default, when Pi's settings cannot be read. */
const PI_DEFAULT_RESERVE_TOKENS = 16_384;
/** The recovery band: a threshold pass that leaves context above this share of the trigger moves to the next method. */
const RECOVERY_BAND_SHARE = 0.8;

export interface CompactionSettings {
  enabled: boolean;
  methodOrder: "shake_then_summarize" | "summarize_only";
  /** 10-95, or -1 for "Default". */
  thresholdPercent: number;
  /** 25,000-500,000, or -1 for "Default"; overrides the percentage. */
  thresholdTokens: number;
}

/** The daemon's defaults (`DEFAULT_COMPACTION_SETTINGS`), used while the file is missing. */
export const DEFAULT_SETTINGS: CompactionSettings = {
  enabled: true,
  methodOrder: "shake_then_summarize",
  thresholdPercent: -1,
  thresholdTokens: -1,
};

/** Both thresholds on "Default": the trigger is Pi's own point, so Pi's check governs by itself. */
export function usesPiPoint(settings: CompactionSettings): boolean {
  return settings.thresholdTokens <= 0 && settings.thresholdPercent <= 0;
}

/**
 * The context size at which maintenance starts: the token limit, else the percentage of the window, else the
 * window less Pi's reserve. A token limit larger than the window never triggers (`Infinity`).
 */
export function triggerTokens(
  settings: CompactionSettings,
  contextWindow: number,
  piReserveTokens: number,
): number {
  if (settings.thresholdTokens > 0) {
    return settings.thresholdTokens > contextWindow ? Infinity : settings.thresholdTokens;
  }
  if (settings.thresholdPercent > 0) return (contextWindow * settings.thresholdPercent) / 100;
  return Math.max(0, contextWindow - piReserveTokens);
}

export function recoveryBand(trigger: number): number {
  return trigger * RECOVERY_BAND_SHARE;
}

/**
 * Whether to cancel one of Pi's `threshold` compactions: Pi Studio's settings govern it (D11). With both
 * thresholds on Default the trigger is Pi's own point, so Pi's decision stands and is never cancelled.
 */
export function shouldCancelThreshold(
  settings: CompactionSettings,
  tokens: number,
  trigger: number,
): boolean {
  if (!settings.enabled) return true;
  if (usesPiPoint(settings)) return false;
  return tokens < trigger;
}

/** Whether a shake runs at a turn that reached the trigger. */
export function shakesFirst(settings: CompactionSettings): boolean {
  return settings.methodOrder === "shake_then_summarize";
}

/**
 * The settings in `text` (`{compaction: {...}}`), each field falling back to its default when absent or out of
 * shape. Throws on text that is not JSON.
 */
export function parseSettings(text: string): CompactionSettings {
  const parsed: unknown = JSON.parse(text);
  const compaction = field(parsed, "compaction");
  const enabled = field(compaction, "enabled");
  const methodOrder = field(compaction, "methodOrder");
  return {
    enabled: typeof enabled === "boolean" ? enabled : DEFAULT_SETTINGS.enabled,
    methodOrder:
      methodOrder === "summarize_only" || methodOrder === "shake_then_summarize"
        ? methodOrder
        : DEFAULT_SETTINGS.methodOrder,
    thresholdPercent: threshold(field(compaction, "thresholdPercent")),
    thresholdTokens: threshold(field(compaction, "thresholdTokens")),
  };
}

/** `source[key]` when `source` is an object holding it, else `undefined`. */
function field(source: unknown, key: string): unknown {
  return source !== null && typeof source === "object" && key in source
    ? source[key as keyof typeof source]
    : undefined;
}

/** A positive finite number, else -1 ("Default"). */
const threshold = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : -1;

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Pi's chars / 4 estimate, like the daemon's manual shake, so both plan on the same scale. */
const estimateText = (text: string): number => Math.ceil(text.length / 4);

/** Messages logged so far in this process: each problem is reported once, not once per turn. */
const logged = new Set<string>();
function logOnce(key: string, message: string): void {
  if (logged.has(key)) return;
  logged.add(key);
  process.stderr.write(`pi-studio maintenance: ${message}\n`);
}

interface SpillItem {
  label: string;
  text: string;
}

/** The spill file's text, as the daemon's `formatSpill` writes it. */
export function formatSpill(items: readonly SpillItem[]): string {
  return items
    .map((item, i) => `===== region ${i + 1} — ${item.label} =====\n${item.text}\n`)
    .join("\n");
}

class SpillCapError extends Error {}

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
 * Saves one shake's originals as `<dir>/<shakeId>.log`, complete under its final name before any `context_edit`
 * names it. Throws {@link SpillCapError} (nothing written) when the folder would pass the cap.
 */
export async function writeSpill(
  dir: string,
  shakeId: string,
  items: readonly SpillItem[],
): Promise<string> {
  if (shakeId === "" || basename(shakeId) !== shakeId || shakeId.startsWith(".")) {
    throw new Error(`invalid shake id ${JSON.stringify(shakeId)}`);
  }
  const body = formatSpill(items);
  const added = Buffer.byteLength(body, "utf8");
  const used = await folderBytes(dir);
  if (used + added > SPILL_FOLDER_CAP_BYTES) {
    throw new SpillCapError(`the folder would pass ${SPILL_FOLDER_CAP_BYTES} bytes`);
  }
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
 * Pi's `compaction.reserveTokens` for the session's model, resolved the way Pi does (model override, then the
 * ordinary setting, then Pi's default) from the effective settings Pi holds in memory: no file is read or
 * locked. Pi's default when they are invalid.
 */
function readPiReserveTokens(pi: ExtensionAPI, ctx: ExtensionContext): number {
  try {
    const model = ctx.model;
    return SettingsManager.inMemory(pi.getSettings()).getCompactionReserveTokens(
      model ? { provider: model.provider, id: model.id } : undefined,
    );
  } catch (err) {
    logOnce(
      "reserve",
      `Pi's compaction reserve is unreadable, assuming the default: ${describeError(err)}`,
    );
    return PI_DEFAULT_RESERVE_TOKENS;
  }
}

export interface MaintenanceOptions {
  /** Pi's reserve (`compaction.reserveTokens`) for the session; read from Pi's in-memory settings by default. */
  piReserveTokens?: (ctx: ExtensionContext) => number;
}

/** The settings, re-read only when the file's identity changes; the last good copy answers an unreadable file. */
function createSettingsReader(path: string | undefined): () => CompactionSettings {
  let key = "";
  let current: CompactionSettings = DEFAULT_SETTINGS;
  return () => {
    if (!path) return current;
    let identity: string;
    try {
      const info = statSync(path);
      identity = `${info.mtimeMs}:${info.size}:${info.ino}`;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        // A missing file means the defaults.
        key = "missing";
        current = DEFAULT_SETTINGS;
      } else {
        logOnce(
          `settings:${path}`,
          `the settings file is unreadable, keeping the last values: ${describeError(err)}`,
        );
      }
      return current;
    }
    if (identity === key) return current;
    try {
      current = parseSettings(readFileSync(path, "utf8"));
      key = identity;
    } catch (err) {
      key = identity;
      logOnce(
        `settings:${path}:${identity}`,
        `the settings file is unreadable, keeping the last values: ${describeError(err)}`,
      );
    }
    return current;
  };
}

/** Builds the extension; the default export uses Pi's own settings for the reserve. */
export function createMaintenanceExtension(
  options: MaintenanceOptions = {},
): (pi: ExtensionAPI) => void {
  return (pi: ExtensionAPI): void => {
    const reserveOf =
      options.piReserveTokens ?? ((ctx: ExtensionContext) => readPiReserveTokens(pi, ctx));
    /** The trigger; Pi's reserve is looked up only when the trigger is Pi's own point (both thresholds on Default). */
    const triggerFor = (
      settings: CompactionSettings,
      contextWindow: number,
      ctx: ExtensionContext,
    ): number => triggerTokens(settings, contextWindow, usesPiPoint(settings) ? reserveOf(ctx) : 0);
    const settingsPath = process.env[CONTEXT_SETTINGS_ENV];
    const shakeRoot = process.env[SHAKE_DIR_ENV];
    const agentId = process.env[AGENT_ID_ENV];
    const spillDir = shakeRoot && agentId ? resolve(shakeRoot, agentId) : undefined;
    const readSettings = createSettingsReader(settingsPath);
    /** Set at a turn that reached the trigger and shake could not clear; consumed when the run settles. */
    let summarizePending = false;

    pi.on("turn_end", async (event, ctx) => {
      try {
        if (event.outcome !== "completed") return undefined;
        const settings = readSettings();
        if (!settings.enabled) return undefined;
        const usage = ctx.getContextUsage();
        if (!usage || !(usage.contextWindow > 0)) return undefined;
        const trigger = triggerFor(settings, usage.contextWindow, ctx);
        // `null` right after a compaction, before the next response: use the estimate of the context to be sent.
        const tokens =
          usage.tokens ??
          event.context.contextMessages.reduce((sum, message) => sum + estimateTokens(message), 0);
        if (tokens < trigger) return undefined;
        const band = recoveryBand(trigger);

        let after = tokens;
        let result: { entries: typeof event.entries } | undefined;
        if (shakesFirst(settings)) {
          if (!spillDir) {
            logOnce("env", `${SHAKE_DIR_ENV} or ${AGENT_ID_ENV} is not set, so nothing is shaken`);
          } else {
            const branch = ctx.sessionManager.getBranch();
            // Planning counts the messages only; the model's request also carries the system prompt and tools.
            const overhead = tokens - projectBranch(branch, estimateText).totalTokens;
            const shakeId = randomUUID();
            const spillPath = join(spillDir, `${shakeId}.log`);
            const plan = planShake(branch, AUTO_PRESET, estimateText, {
              spillPath,
              targetTokens: Math.max(0, band - overhead),
            });
            if (plan.drafts.length > 0 && plan.items.length > 0) {
              try {
                await writeSpill(
                  spillDir,
                  shakeId,
                  plan.items.map(({ label, text }) => ({ label, text })),
                );
                after = Math.max(0, tokens - plan.savedTokens);
                result = {
                  entries: [
                    ...event.entries,
                    ...plan.drafts,
                    {
                      type: "custom",
                      customType: SHAKE_MARKER_TYPE,
                      data: {
                        shakeId,
                        auto: true,
                        tokensBefore: tokens,
                        tokensAfter: after,
                        regions: plan.items.length,
                        spill: spillPath,
                      },
                    },
                  ],
                };
              } catch (err) {
                if (err instanceof SpillCapError) {
                  logOnce(
                    "cap",
                    `the spill folder is full, skipping automatic shake: ${err.message}`,
                  );
                } else {
                  logOnce(
                    "spill",
                    `saving the originals failed, skipping automatic shake: ${describeError(err)}`,
                  );
                }
              }
            }
          }
        }
        // The next method: summarize once the run has settled (`ctx.compact()` aborts a running run).
        if (after >= band) summarizePending = true;
        return result;
      } catch (err) {
        logOnce("turn_end", `automatic shake failed: ${describeError(err)}`);
        return undefined;
      }
    });

    pi.on("agent_settled", (event, ctx) => {
      const pending = summarizePending;
      summarizePending = false;
      if (!pending || event.aborted) return;
      try {
        const settings = readSettings();
        if (!settings.enabled) return;
        const usage = ctx.getContextUsage();
        // `null` means Pi has just compacted: nothing left to summarize (a second compaction would fail).
        if (!usage || usage.tokens === null || !(usage.contextWindow > 0)) return;
        const band = recoveryBand(triggerFor(settings, usage.contextWindow, ctx));
        if (usage.tokens < band) return;
        ctx.compact({
          onError: (error) => logOnce("compact", `summary failed: ${describeError(error)}`),
        });
      } catch (err) {
        logOnce("settled", `summary request failed: ${describeError(err)}`);
      }
    });

    pi.on("session_before_compact", (event, ctx) => {
      if (event.reason !== "threshold") return undefined;
      try {
        const settings = readSettings();
        const usage = ctx.getContextUsage();
        const window = usage?.contextWindow ?? ctx.model?.contextWindow ?? 0;
        const tokens = usage?.tokens ?? event.preparation.tokensBefore;
        const trigger = triggerFor(settings, window, ctx);
        if (shouldCancelThreshold(settings, tokens, trigger)) {
          ctx.ui.setStatus(MAINTENANCE_STATUS_KEY, STATUS_CANCEL);
          return { cancel: true };
        }
        ctx.ui.setStatus(MAINTENANCE_STATUS_KEY, STATUS_PROCEED);
      } catch (err) {
        logOnce(
          "before_compact",
          `threshold check failed, leaving Pi's compaction alone: ${describeError(err)}`,
        );
      }
      return undefined;
    });

    // Re-reads the resources in the live process (D15). Hidden like {@link REFRESH_MODELS_COMMAND}: the
    // daemon filters both out of `get_commands`, so a user is never offered them.
    pi.registerCommand(RELOAD_COMMAND, {
      description: "Pi Studio: re-read this process's resources (MCP config included)",
      handler: async (_args, ctx) => {
        await ctx.reload();
        return;
      },
    });

    // Local only: the endpoints' own catalogues are the daemon's business (custom-provider sync).
    pi.registerCommand(REFRESH_MODELS_COMMAND, {
      description: "Pi Studio: read models.json and the credentials again",
      handler: async (_args, ctx) => {
        try {
          await ctx.modelRegistry.refresh({ allowNetwork: false });
        } catch (err) {
          logOnce(
            "refresh-models",
            `reading the model configuration failed: ${describeError(err)}`,
          );
        }
      },
    });
  };
}

export default createMaintenanceExtension();
