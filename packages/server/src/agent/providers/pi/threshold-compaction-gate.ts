/**
 * The in-band marker of the built-in maintenance extension: `ctx.ui.setStatus(MAINTENANCE_STATUS_KEY, text)`
 * from its `session_before_compact` handler says what became of the `threshold` compaction Pi just announced
 * (swe/features/context-shake.md § Automatic maintenance): `cancel`, or `proceed` for a compaction that goes
 * ahead. Mirrors `MAINTENANCE_STATUS_KEY` and `STATUS_CANCEL` of `builtin-extensions/maintenance.ts`, which is
 * self-contained and cannot share them; `maintenance-events.test.ts` keeps the two in step.
 */
export const MAINTENANCE_STATUS_KEY = "pi-studio-maintenance";
export const MAINTENANCE_CANCEL = "cancel";

/**
 * Filters the raw frames Pi writes so a `threshold` compaction the maintenance extension cancelled leaves no
 * trace, and the marker that says so never reaches a client.
 *
 * Pi announces `compaction_start` before the extension's `session_before_compact` hook runs, then
 * `compaction_end {aborted: true}` when the hook cancels, and repeats the attempt at every check: after each
 * turn, after `agent_end` and before the next prompt (P4). A cancel's end looks exactly like one a user ended with
 * `abort_compaction`, so only the marker (`extension_ui_request` `setStatus`, between the start and the end) tells
 * them apart. The gate therefore holds every `threshold` start until the next frame:
 *
 * - the marker `cancel` drops the held start and the `compaction_end` that follows it;
 * - any other marker text releases the start (the compaction goes ahead and shows as usual);
 * - a frame that is not the marker releases the start first (no extension loaded, so no marker comes).
 *
 * The marker frame is always consumed. Manual and overflow compactions pass straight through, as does a
 * `threshold` compaction the user aborts after the extension let it proceed.
 */
export interface ThresholdCompactionGate {
  /** The frames to hand on, in order, for one frame Pi wrote: none, that frame, or a released start and then it. */
  accept(frame: unknown): unknown[];
}

function isMarker(frame: Record<string, unknown>): boolean {
  return (
    frame.type === "extension_ui_request" &&
    frame.method === "setStatus" &&
    frame.statusKey === MAINTENANCE_STATUS_KEY
  );
}

export function createThresholdCompactionGate(): ThresholdCompactionGate {
  /** A `threshold` `compaction_start` waiting for the marker. */
  let held: unknown;
  /** The `compaction_end` of a cancelled start is still to come: drop it. */
  let dropEnd = false;

  return {
    accept(raw: unknown): unknown[] {
      const frame: Record<string, unknown> =
        raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};

      if (isMarker(frame)) {
        const start = held;
        held = undefined;
        if (start === undefined) return [];
        if (frame.statusText === MAINTENANCE_CANCEL) {
          dropEnd = true;
          return [];
        }
        return [start];
      }

      const out: unknown[] = [];
      if (held !== undefined) {
        out.push(held);
        held = undefined;
      }
      if (frame.type === "compaction_start") {
        // A new compaction ends the previous pair: a cancelled one whose end never came must not eat this one's.
        dropEnd = false;
        if (frame.reason === "threshold") {
          held = raw;
          return out;
        }
      } else if (frame.type === "compaction_end" && dropEnd) {
        dropEnd = false;
        return out;
      }
      out.push(raw);
      return out;
    },
  };
}
