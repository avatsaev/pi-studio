/**
 * ContextMeter — the status bar's context segment body (sprint-074): a 160 × 6 px loading-bar
 * track instead of the old `42% (84k/200k)` text. When Auto-Compact has a trigger, a tick marks it
 * and the track beyond it is hatched (the compaction zone); the fill's tone is measured against it.
 * All decisions (fraction, tone, text, tooltip) come from `context-meter.ts`; this component only
 * maps them to markup. Non-interactive here — `ContextMeterPopover` wraps it.
 */

import { clsx } from "clsx";
import type { SessionStats } from "../../stores/stats-store.js";
import {
  meterFill,
  meterState,
  meterText,
  meterTitle,
  meterTone,
  meterValueNow,
  type MeterTrigger,
} from "./context-meter.js";
import styles from "./ContextMeter.module.css";

export interface ContextMeterProps {
  stats: SessionStats | undefined;
  compacting: boolean;
  /** Where Auto-Compact starts; `null` draws no marker and keeps the fixed tone scale. */
  trigger?: MeterTrigger | null;
  /** The trigger line of the tooltip (`meterTriggerNote`). */
  triggerNote?: string;
  /** Stretch the track to the container's width (the popover's copy) instead of the 160 px bar. */
  wide?: boolean;
}

export function ContextMeter({
  stats,
  compacting,
  trigger = null,
  triggerNote,
  wide = false,
}: ContextMeterProps) {
  const state = meterState(stats, compacting);
  const text = meterText(state);
  const valueNow = meterValueNow(state);
  const estimated = state.kind === "value" && state.estimated;
  const tone = state.kind === "value" ? meterTone(state.fraction, trigger?.fraction) : "normal";
  const triggerAt = state.kind === "value" && trigger ? `${trigger.fraction * 100}%` : undefined;

  return (
    <span
      className={clsx(styles.meter, wide && styles.meterWide)}
      title={meterTitle(stats, state, triggerNote)}
    >
      <span
        role="meter"
        aria-label="Context usage"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={valueNow}
        aria-valuetext={state.kind === "value" && !estimated ? undefined : text}
        className={clsx(
          styles.track,
          wide && styles.trackWide,
          state.kind === "unknown" && styles.trackUnknown,
          state.kind === "compacting" && styles.trackCompacting,
        )}
      >
        <span className={styles.rail}>
          {triggerAt !== undefined && <span className={styles.zone} style={{ left: triggerAt }} />}
          {state.kind === "value" && (
            <span
              className={clsx(
                styles.fill,
                tone === "warning" && styles.fillWarning,
                tone === "danger" && styles.fillDanger,
                estimated && styles.fillEstimated,
              )}
              style={{ width: `${meterFill(state) * 100}%` }}
            />
          )}
          {state.kind === "compacting" && <span className={styles.sweep} />}
        </span>
        {triggerAt !== undefined && <span className={styles.tick} style={{ left: triggerAt }} />}
      </span>
      <span className={styles.label}>{text}</span>
    </span>
  );
}
