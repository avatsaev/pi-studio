/**
 * Where automatic compaction starts, worked out the way the daemon's maintenance extension does
 * (`triggerTokens` in `builtin-extensions/maintenance.ts`): the token limit, else the percentage of
 * the window, else the window less Pi's reserve. Pure; shared by Settings → Context's sentence and
 * the status bar's context meter, so the two never disagree.
 */

import type { ContextCompactionSettings } from "@av-pi-studio/protocol";

/** The "use the default" value of both numeric settings. */
export const DEFAULT_VALUE = -1;

/**
 * Pi's `compaction.reserveTokens` default: what "Default" leaves free below the window. The daemon
 * reads the real value from Pi's settings; the workbench cannot, so a changed reserve moves the
 * real trigger a little off the one shown.
 */
export const DEFAULT_RESERVE_TOKENS = 16_384;

/** The trigger when no token limit is set: the percentage of the window, else the window less the reserve. */
export function percentTrigger(thresholdPercent: number, windowTokens: number): number {
  return thresholdPercent === DEFAULT_VALUE
    ? Math.max(0, windowTokens - DEFAULT_RESERVE_TOKENS)
    : Math.floor((windowTokens * thresholdPercent) / 100);
}

/**
 * The context size, in tokens, at which automatic compaction starts; `null` when it never does
 * (Auto-Compact off, the window unknown, or a token limit above the window).
 */
export function compactionTrigger(
  settings: ContextCompactionSettings,
  windowTokens: number | undefined,
): number | null {
  if (!settings.enabled || !windowTokens || windowTokens <= 0) return null;
  if (settings.thresholdTokens !== DEFAULT_VALUE) {
    return settings.thresholdTokens > windowTokens ? null : settings.thresholdTokens;
  }
  return percentTrigger(settings.thresholdPercent, windowTokens);
}
