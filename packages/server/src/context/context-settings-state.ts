import { mkdir, open, rename, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

import {
  contextCompactionSettingsSchema,
  type ContextCompactionSettings,
  type ContextCompactionSettingsPatch,
} from "@av-pi-studio/protocol";
import { z } from "zod";

import type { Logger } from "../logging/logger.js";
import { loadStore } from "../persistence/atomic-store.js";

/**
 * `$PI_STUDIO_HOME/context-settings.json` — the daemon-wide automatic-compaction policy
 * (swe/features/context-shake.md § Settings → Storage). The daemon is the only writer; the Pi
 * extension reads the file, so every write is temp-file + rename (0600) and the extension never
 * sees half a document. Fields are optional on disk (`.passthrough()`); the daemon applies the
 * defaults, so a file written by a newer or older daemon still loads.
 */

/** Env var the daemon sets on every Pi spawn: the absolute path of the settings file. */
export const CONTEXT_SETTINGS_ENV = "PI_STUDIO_CONTEXT_SETTINGS";

export const DEFAULT_COMPACTION_SETTINGS: ContextCompactionSettings = {
  enabled: true,
  methodOrder: "shake_then_summarize",
  thresholdPercent: -1,
  thresholdTokens: -1,
};

const fileSchema = z
  .object({
    version: z.literal(1).optional(),
    compaction: contextCompactionSettingsSchema.partial().optional(),
  })
  .passthrough();

export function contextSettingsPath(home: string): string {
  return join(home, "context-settings.json");
}

/** The effective settings: defaults under whatever the file holds. A damaged file is set aside
 *  (`loadStore`) and the defaults answer; an unreadable one throws rather than being replaced. */
export async function loadContextSettings(
  home: string,
  logger: Logger,
): Promise<ContextCompactionSettings> {
  const file = await loadStore(contextSettingsPath(home), fileSchema, {}, logger);
  return { ...DEFAULT_COMPACTION_SETTINGS, ...file.compaction };
}

/** Atomic, owner-only write of the whole effective document. */
export async function saveContextSettings(
  home: string,
  compaction: ContextCompactionSettings,
): Promise<void> {
  const path = contextSettingsPath(home);
  const json = `${JSON.stringify({ version: 1, compaction }, null, 2)}\n`;
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  try {
    const handle = await open(tmp, "w", 0o600);
    try {
      await handle.writeFile(json, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, path);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

/** Present patch fields overwrite; absent (or `undefined`) ones keep the current value. */
export function applyContextSettingsPatch(
  current: ContextCompactionSettings,
  patch: ContextCompactionSettingsPatch,
): ContextCompactionSettings {
  return {
    enabled: patch.enabled ?? current.enabled,
    methodOrder: patch.methodOrder ?? current.methodOrder,
    thresholdPercent: patch.thresholdPercent ?? current.thresholdPercent,
    thresholdTokens: patch.thresholdTokens ?? current.thresholdTokens,
  };
}
