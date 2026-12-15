/**
 * The popover buttons' state, as pure priority tables (sprint-074, sprint-191). Compact now:
 * a shake in progress (disabled, nothing to cancel) and compacting (the button becomes Cancel)
 * beat everything, then the reasons Compact now is unavailable, then available. Shake: hidden
 * without the daemon's `contextShake`, disabled whenever compacting or Compact now is.
 */

export type CompactAction =
  | { kind: "cancel"; note?: undefined }
  | { kind: "disabled"; note: string }
  | { kind: "compact"; note?: undefined };

export const SHAKING_NOTE = "Shaking…";

export function compactAction(input: {
  compacting: boolean;
  /** A shake (not a compaction) is the maintenance in progress. */
  shaking: boolean;
  running: boolean;
  hasAgent: boolean;
  connected: boolean;
}): CompactAction {
  if (input.shaking) return { kind: "disabled", note: SHAKING_NOTE };
  if (input.compacting) return { kind: "cancel" };
  if (!input.connected) return { kind: "disabled", note: "Not connected" };
  if (!input.hasAgent) return { kind: "disabled", note: "Nothing to compact yet" };
  if (input.running) return { kind: "disabled", note: "Wait for the agent to finish" };
  return { kind: "compact" };
}

export type ShakeAction = { kind: "hidden" } | { kind: "disabled" } | { kind: "shake" };

/** Shake is offered exactly when Compact now is (`compactAction` is `compact`) and it is supported. */
export function shakeAction(input: {
  /** `server_info.features.contextShake`. */
  supported: boolean;
  compact: CompactAction;
}): ShakeAction {
  if (!input.supported) return { kind: "hidden" };
  return input.compact.kind === "compact" ? { kind: "shake" } : { kind: "disabled" };
}

export const SHAKE_DESCRIPTION = "Remove heavy old tool output, no model call";
export const NOTHING_TO_SHAKE_NOTE =
  "Nothing to shake: no heavy content outside the last ~4k tokens";
