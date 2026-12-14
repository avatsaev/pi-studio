/**
 * User message row — shrink-to-fit accent bubble on the shared rail scaffold (design spec § 04,
 * sprint-059/task-003), right-aligned within the content column (`.userAligned`, task-005 follow-
 * up) so it stays visually distinct from the left-flowing assistant/tool rows sharing the same
 * rail — the disc/connector stay on the rail's fixed left column for continuity; only the bubble,
 * meta line and image row shift to the content column's right edge. The rail disc is a
 * `color-mix(statusSuccess 65%, surface3)` fill with a `successForeground` (white) icon — a
 * distinct green marker for "this is you" without the raw saturation of the full-strength token
 * (tried and walked back after user feedback), and not the low-opacity muted tint other non-accent
 * discs (`ErrorRow`, `ReasoningRow`) use, which read as too bland here; the bubble itself stays
 * accent-tinted. Images render at up to
 * 200×150 inside the bubble's content column, matching the POC's inline
 * `userBubble.appendChild(img)` styling. Clicking a thumbnail opens it full-size in a `Dialog`.
 *
 * `row.pending` (optimistic echo not yet confirmed by the server's `user_message` broadcast —
 * see Composer.tsx) dims the whole row via CSS; `row.failed` (the RPC rejected before
 * confirmation ever arrived) turns the bubble into a destructive-tinted variant of itself and
 * appends a "failed to send" label to the meta line instead of a solid error fill — this is a
 * transient, retryable state, not an end state. `row.queued` (steered mid-turn, not yet handed to
 * the LLM — cleared by a `queue_update` stream event, see `timeline/reducer.ts`'s
 * `onQueueUpdate`) shows a small "queued" chip on the meta line. All three are terminal/transient
 * states set by the reducer — this component only reflects them. A confirmed queued row also shows
 * Edit and Send now beside the chip (`queueActions`, present only with the daemon's
 * `steeringControls` feature and while no request hides them — `features/chat/queue-actions.ts`).
 */

import { Clock, GitFork, Pencil, SendHorizontal, User } from "lucide-react";
import { clsx } from "clsx";
import { Icon, IconButton, Spinner } from "@av-pi-studio/ui-library";
import { CopyButton } from "../../../timeline/CopyButton.js";
import { formatMetaTime } from "../../../timeline/format-meta-time.js";
import type { UserRow as UserRowModel } from "../../../timeline/row-model.js";
import type { QueueRowActions } from "../use-queue-actions.js";
import { AttachedImages } from "./AttachedImages.js";
import { RowShell } from "./RowShell.js";
import shellStyles from "./RowShell.module.css";
import styles from "./rows.module.css";

/** § 12 copy deck — the row affordance's visible tooltip, shown on hover and on focus. */
export const FORK_ROW_TOOLTIP = "Fork from here";
/** § 11 keyboard/assistive-tech — the accessible name, deliberately more descriptive than the
 * tooltip so a screen-reader user hears the action AND that it targets "this message" without
 * needing row context first. */
export const FORK_ROW_ARIA_LABEL = "Fork conversation from this message";

/** Queued-row buttons: title and accessible name are the same sentence (spec § Workbench). */
export const EDIT_QUEUED_LABEL = "Edit: take back into the composer";
export const SEND_NOW_LABEL = "Send now: stop the current turn and send this";

/** What a row's fork button needs: the click, and whether it is the clicked one (spinner) or a
 * fork of the session is in flight elsewhere (disabled). */
export interface ForkButtonState {
  onFork: () => void;
  /** This button's fork is in flight: a spinner replaces the icon. */
  pending: boolean;
  /** A fork of this session is in flight: the button cannot be pressed. */
  disabled: boolean;
}

export interface UserRowProps {
  row: UserRowModel;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
  /**
   * Fork affordance — `null`/`undefined` when this row cannot offer a fork button (session-level
   * gate false, or an optimistic pending/failed row has no ordinal). Presence alone decides whether
   * the button renders at all.
   */
  fork?: ForkButtonState | null;
  /** Edit / Send now on a queued row — `null`/`undefined` when the row offers neither. */
  queueActions?: QueueRowActions | null;
}

export function UserRow({ row, connector, fork, queueActions }: UserRowProps) {
  const time = formatMetaTime(row.timestamp);

  return (
    <RowShell
      disc={<Icon icon={User} size="xs" color="var(--pi-color-successForeground)" />}
      discClassName={styles.userDisc}
      connector={connector}
      className={clsx(styles.userAligned, row.pending && styles.userPendingRow)}
      meta={
        <>
          You
          {time && <span className={shellStyles.metaTime}> · {time}</span>}
          {row.failed && " · failed to send"}
        </>
      }
      metaTrailing={
        <>
          {row.queued && !row.failed && (
            <span className={styles.queuedBadge}>
              <Clock size={9} />
              queued
            </span>
          )}
          {row.queued && !row.pending && !row.failed && queueActions && (
            <span className={styles.queueActions}>
              <IconButton
                hoverBase="var(--pi-color-surface3)"
                title={EDIT_QUEUED_LABEL}
                aria-label={EDIT_QUEUED_LABEL}
                onClick={queueActions.onEdit}
              >
                <Pencil size={12} strokeWidth={1.8} aria-hidden="true" />
              </IconButton>
              <IconButton
                hoverBase="var(--pi-color-surface3)"
                title={SEND_NOW_LABEL}
                aria-label={SEND_NOW_LABEL}
                onClick={queueActions.onSendNow}
              >
                <SendHorizontal size={12} strokeWidth={1.8} aria-hidden="true" />
              </IconButton>
            </span>
          )}
          <span
            className={clsx(shellStyles.copyAction, row.failed && shellStyles.copyActionPersistent)}
          >
            <CopyButton
              text={row.text}
              ariaLabel="Copy message"
              hoverBase="var(--pi-color-surface3)"
            />
          </span>
          {fork && (
            <IconButton
              className={clsx(
                shellStyles.forkButton,
                fork.pending && shellStyles.forkButtonPending,
              )}
              hoverBase="var(--pi-color-surface3)"
              title={FORK_ROW_TOOLTIP}
              aria-label={FORK_ROW_ARIA_LABEL}
              aria-busy={fork.pending || undefined}
              disabled={fork.disabled}
              onClick={fork.onFork}
            >
              {fork.pending ? (
                <Spinner size="xs" aria-label="Forking" />
              ) : (
                <GitFork size={13} strokeWidth={1.8} aria-hidden="true" />
              )}
            </IconButton>
          )}
        </>
      }
    >
      <span className={clsx(styles.userBubble, row.failed && styles.userBubbleFailed)}>
        {row.text}
      </span>
      <AttachedImages images={row.images} />
    </RowShell>
  );
}
