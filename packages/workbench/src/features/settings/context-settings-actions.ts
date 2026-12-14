/**
 * What Settings → Context's controls do, outside React. Each change saves at once (switch toggle,
 * select change). The new value is shown while the request is out and given up again — never
 * flipped back from a guess — when the request fails, which toasts.
 */

import type {
  ContextCompactionSettings,
  ContextCompactionSettingsPatch,
} from "@av-pi-studio/protocol";

/** The SDK member a save uses (`PiStudioClient` satisfies it). */
export interface ContextSettingsClient {
  setContextSettings(
    compaction: ContextCompactionSettingsPatch,
  ): Promise<ContextCompactionSettings>;
}

/** `pending` with the keys of `patch` taken out: what is still in flight once `patch` ended. */
export function withoutPatch(
  pending: ContextCompactionSettingsPatch,
  patch: ContextCompactionSettingsPatch,
): ContextCompactionSettingsPatch {
  const rest = { ...pending };
  for (const key of Object.keys(patch)) delete (rest as Record<string, unknown>)[key];
  return rest;
}

/** The toast for a failed save. */
export function saveFailureText(error: unknown): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `Could not save the context settings: ${reason}`;
}

/**
 * Saves `patch`. `hooks.begin(patch)` shows it while the request is out and `hooks.end(patch)`
 * ends that, after `applyResult` received the daemon's effective values or after a failure (the
 * revert). Saves may overlap: each ends only its own keys. Resolves the text of an error to toast,
 * or `null`.
 */
export async function saveContextSettings(
  client: ContextSettingsClient,
  patch: ContextCompactionSettingsPatch,
  hooks: {
    applyResult: (settings: ContextCompactionSettings) => void;
    begin: (patch: ContextCompactionSettingsPatch) => void;
    end: (patch: ContextCompactionSettingsPatch) => void;
  },
): Promise<string | null> {
  hooks.begin(patch);
  try {
    hooks.applyResult(await client.setContextSettings(patch));
    return null;
  } catch (error) {
    return saveFailureText(error);
  } finally {
    hooks.end(patch);
  }
}
