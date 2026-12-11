/**
 * "N queued" bar above the composer card, with **Send all now**: cancel the running turn and send
 * the queued messages, oldest first (`queue-actions.ts`'s `forceQueuedMessage` without an id).
 * Rendered only with the daemon's `steeringControls` feature and while two or more messages are
 * queued; with one the row's own Send now is the same action.
 */

import { Button } from "@av-pi-studio/ui-library";
import { useQueueBar } from "./use-queue-actions.js";
import styles from "./QueueBar.module.css";

export const SEND_ALL_NOW_LABEL =
  "Send all now: stop the current turn and send the queued messages, oldest first";

export function QueueBar({ sessionId }: { sessionId: string }) {
  const { visible, count, forcing, sendAllNow } = useQueueBar(sessionId);
  if (!visible) return null;
  return (
    <div className={styles.bar}>
      <span className={styles.count}>{count} queued</span>
      <Button
        variant="ghost"
        size="xs"
        title={SEND_ALL_NOW_LABEL}
        aria-label={SEND_ALL_NOW_LABEL}
        disabled={forcing}
        onClick={sendAllNow}
      >
        Send all now
      </Button>
    </div>
  );
}
