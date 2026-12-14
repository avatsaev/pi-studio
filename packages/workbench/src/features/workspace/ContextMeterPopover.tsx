/**
 * ContextMeterPopover — the status bar's context segment as an interactive control (sprint-074):
 * the meter is the trigger of a popover showing exact usage, an optional instructions field, and
 * one button — **Cancel** while compacting, otherwise **Compact now** (disabled with a reason
 * while the agent is running / not yet created / the daemon is unreachable). All sending goes
 * through `compaction-store`'s `compactSession`, the same action the composer's `/compact` uses.
 * With the daemon's `contextShake` an outlined **Shake** button sits beside Compact now (the
 * store's `shakeSession`, shared with `/shake`); it has no Cancel, so a shake in progress just
 * disables both buttons.
 * The popover deliberately stays open while a compaction runs so Cancel is reachable; Radix
 * returns focus to the trigger on Escape/outside press.
 */

import { useState } from "react";
import { Button, Popover, PopoverContent, TextArea } from "@av-pi-studio/ui-library";
import { useIsCompacting } from "../../hooks/use-is-compacting.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { useCompactionStore } from "../../stores/compaction-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import type { SessionStats } from "../../stores/stats-store.js";
import { compactionLabel, pendingCompaction } from "../../timeline/compaction.js";
import { ContextMeter } from "./ContextMeter.js";
import { meterState, meterText, meterTitle } from "./context-meter.js";
import {
  compactAction,
  NOTHING_TO_SHAKE_NOTE,
  SHAKE_DESCRIPTION,
  shakeAction,
} from "./compact-action.js";
import styles from "./ContextMeterPopover.module.css";

export interface ContextMeterPopoverProps {
  sessionId: string;
  stats: SessionStats | undefined;
}

export function ContextMeterPopover({ sessionId, stats }: ContextMeterPopoverProps) {
  const [instructions, setInstructions] = useState("");
  const [nothingToShake, setNothingToShake] = useState(false);
  const compacting = useIsCompacting(sessionId);
  const connected = useConnectionStore((s) => s.status === "open");
  const agentId = useSessionStore((s) => s.sessions[sessionId]?.agentId ?? null);
  const running = useSessionStore((s) => s.sessions[sessionId]?.status === "running");
  const started = useSessionStore((s) =>
    pendingCompaction(s.sessions[sessionId]?.timeline.rows ?? []),
  );
  const error = useCompactionStore((s) => s.lastErrorBySession[sessionId]);
  const compactSession = useCompactionStore((s) => s.compactSession);
  const shakeSession = useCompactionStore((s) => s.shakeSession);
  const shakeSupported = useConnectionStore((s) =>
    Boolean(s.serverInfo?.features?.["contextShake"]),
  );
  const shakePending = useCompactionStore((s) => s.shakingBySession[sessionId] === true);
  const shaking = shakePending || started?.method === "shake";
  const cancelCompaction = useCompactionStore((s) => s.cancelCompaction);

  const state = meterState(stats, compacting);
  const action = compactAction({
    compacting,
    shaking,
    running,
    hasAgent: agentId !== null,
    connected,
  });
  const shake = shakeAction({ supported: shakeSupported, compact: action });
  const note =
    action.kind === "cancel" ? (started ? compactionLabel(started) : "Compacting…") : action.note;

  async function handleCompact(): Promise<void> {
    const result = await compactSession(sessionId, instructions.trim() || undefined);
    if (result.ok) setInstructions(""); // cleared on success, kept on failure so it can be retried
  }

  async function handleShake(): Promise<void> {
    setNothingToShake(false);
    const result = await shakeSession(sessionId);
    if (result.ok && result.outcome === "nothing_to_shake") setNothingToShake(true);
  }

  return (
    <Popover.Root onOpenChange={() => setNothingToShake(false)}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={styles.trigger}
          aria-label="Context usage — open compaction options"
        >
          <ContextMeter stats={stats} compacting={compacting} />
        </button>
      </Popover.Trigger>
      <PopoverContent width={320} aria-label="Compact context">
        <div className={styles.body}>
          <div className={styles.heading}>Context</div>
          <ContextMeter stats={stats} compacting={compacting} wide />
          <div className={styles.detail}>
            {state.kind === "value"
              ? `${meterTitle(stats, state)} (${meterText(state)})`
              : meterTitle(stats, state)}
          </div>

          <label className={styles.field}>
            <span className={styles.fieldLabel}>Instructions (optional)</span>
            <TextArea
              value={instructions}
              rows={3}
              placeholder="e.g. focus on the auth refactor"
              disabled={compacting}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>

          {error && !compacting && (
            <div role="alert" className={styles.error}>
              {error}
            </div>
          )}
          {note && <div className={styles.note}>{note}</div>}
          {shake.kind !== "hidden" && <div className={styles.note}>{SHAKE_DESCRIPTION}</div>}
          {nothingToShake && (
            <div role="status" className={styles.note}>
              {NOTHING_TO_SHAKE_NOTE}
            </div>
          )}

          <div className={styles.actions}>
            {shake.kind !== "hidden" && (
              <Button
                variant="outline"
                size="sm"
                disabled={shake.kind === "disabled"}
                onClick={() => void handleShake()}
              >
                Shake
              </Button>
            )}
            {action.kind === "cancel" ? (
              <Button variant="outline" size="sm" onClick={() => void cancelCompaction(sessionId)}>
                Cancel
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                disabled={action.kind === "disabled"}
                onClick={() => void handleCompact()}
              >
                Compact now
              </Button>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover.Root>
  );
}
