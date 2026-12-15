/**
 * Pure state for the status bar's context meter (sprint-074). No store/DOM access: every function
 * takes plain values, so the whole decision table is unit-testable.
 */

import type { ContextCompactionSettings } from "@av-pi-studio/protocol";
import { compactionTrigger } from "../../lib/compaction-trigger.js";
import type { SessionStats } from "../../stores/stats-store.js";
import { formatPercent, formatTokens } from "./status-bar-format.js";

export type MeterState =
  | { kind: "compacting" }
  | { kind: "unknown" }
  | { kind: "value"; fraction: number; estimated: boolean };

export type MeterTone = "normal" | "warning" | "danger";

/** Without a trigger to measure against: warn at 70% of the window, danger at 90%. */
const WARNING_AT = 0.7;
const DANGER_AT = 0.9;

/**
 * With a trigger, the fill warns from this share of it — the daemon's recovery band, the point
 * under which a maintenance pass counts as having made enough room (`RECOVERY_BAND_SHARE` in
 * `maintenance.ts`) — and turns to danger once it is reached.
 */
const WARN_SHARE_OF_TRIGGER = 0.8;

/** Where automatic compaction starts, in tokens and as a 0–1 share of the window. */
export interface MeterTrigger {
  tokens: number;
  fraction: number;
}

/** `null` when it never starts (Auto-Compact off, settings or window unknown, limit above the window). */
export function meterTrigger(
  settings: ContextCompactionSettings | null,
  windowTokens: number | undefined,
): MeterTrigger | null {
  if (!settings || !windowTokens) return null;
  const tokens = compactionTrigger(settings, windowTokens);
  return tokens === null ? null : { tokens, fraction: tokens / windowTokens };
}

/** Compacting wins over everything; otherwise tokens/window beats the reported percent. */
export function meterState(stats: SessionStats | undefined, compacting: boolean): MeterState {
  if (compacting) return { kind: "compacting" };
  const estimated = stats?.contextEstimated === true;
  if (stats?.contextTokens !== undefined && stats.contextWindow) {
    return { kind: "value", fraction: stats.contextTokens / stats.contextWindow, estimated };
  }
  if (stats?.contextPercent !== undefined) {
    return { kind: "value", fraction: stats.contextPercent / 100, estimated };
  }
  return { kind: "unknown" };
}

/** `trigger` is the trigger's share of the window; without one the fixed 70% / 90% scale applies. */
export function meterTone(fraction: number, trigger?: number | null): MeterTone {
  if (trigger) {
    if (fraction >= trigger) return "danger";
    if (fraction >= trigger * WARN_SHARE_OF_TRIGGER) return "warning";
    return "normal";
  }
  if (fraction >= DANGER_AT) return "danger";
  if (fraction >= WARNING_AT) return "warning";
  return "normal";
}

/** The bar's fill width as a 0–1 fraction. */
export function meterFill(state: MeterState): number {
  return state.kind === "value" ? Math.min(Math.max(state.fraction, 0), 1) : 0;
}

export function meterText(state: MeterState): string {
  switch (state.kind) {
    case "compacting":
      return "Compacting…";
    case "unknown":
      return "—";
    case "value":
      return `${state.estimated ? "~" : ""}${formatPercent(state.fraction * 100)}`;
  }
}

/**
 * The line that says when Auto-Compact starts and how; `undefined` while the settings or the
 * window are unknown.
 */
export function meterTriggerNote(
  settings: ContextCompactionSettings | null,
  trigger: MeterTrigger | null,
  windowTokens: number | undefined,
): string | undefined {
  if (!settings || !windowTokens) return undefined;
  if (!settings.enabled) return "Auto-compact is off";
  if (!trigger) return "Auto-compact never starts: the token limit is above the window";
  const at = `Auto-compact at ${formatTokens(trigger.tokens)} (${formatPercent(trigger.fraction * 100)})`;
  return settings.methodOrder === "shake_then_summarize"
    ? `${at}: shake first, then summarize if still above ${formatTokens(trigger.tokens * WARN_SHARE_OF_TRIGGER)}`
    : `${at}: summarize`;
}

/**
 * Tooltip: the absolute token numbers, flagged when they are Pi's post-compaction estimate, and
 * the trigger line on a second row when there is one.
 */
export function meterTitle(
  stats: SessionStats | undefined,
  state: MeterState,
  triggerNote?: string,
): string {
  const usage = usageTitle(stats, state);
  return state.kind === "value" && triggerNote ? `${usage}\n${triggerNote}` : usage;
}

function usageTitle(stats: SessionStats | undefined, state: MeterState): string {
  if (state.kind === "compacting") return "Compacting context…";
  if (state.kind === "unknown") return "Context usage unknown";
  const window = formatTokens(stats?.contextWindow);
  const tokens =
    stats?.contextTokens !== undefined && stats.contextWindow
      ? formatTokens(stats.contextTokens)
      : undefined;
  if (tokens === undefined) return `${meterText(state)} of ${window} tokens`;
  return state.estimated
    ? `≈ ${tokens} / ${window} tokens (estimate)`
    : `${tokens} / ${window} tokens`;
}

/** `aria-valuenow` (0–100), omitted when there is no value to report. */
export function meterValueNow(state: MeterState): number | undefined {
  return state.kind === "value" ? Math.round(meterFill(state) * 100) : undefined;
}
