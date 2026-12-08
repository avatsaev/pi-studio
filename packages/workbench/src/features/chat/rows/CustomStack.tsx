/**
 * The stack item (swe/features/custom-message-rows.md § Stacks): a run of two or more consecutive
 * custom messages of one type, as a single line that opens onto a compact log.
 *
 * - Closed: the chevron, the label, the shared prefix (muted) ` — ` the newest member's remainder (or,
 *   with no prefix, its one-line text, or its folded summary when it is markup), a count badge and the
 *   newest member's time. When the newest member is neither one-line prose nor markup the line ends
 *   after the count and its body renders under it.
 * - Open: the line shows the label, the count and the time; under it the log: the prefix once, then
 *   one entry per member (its time, with seconds when a neighbour shares its minute, and its remainder
 *   or whole body). Only the last 50 members are rendered; "Show 50 more" adds 50.
 *
 * Whether the stack is open is the timeline's (`open` / `onToggle`, a set of member ids beside the fold
 * state), so a virtualised stack that unmounts and mounts again comes back as it was.
 */

import { useMemo, useState, type KeyboardEvent } from "react";
import { ChevronRight, Puzzle } from "lucide-react";
import { clsx } from "clsx";
import { Icon, StatusBadge } from "@av-pi-studio/ui-library";
import { markupView } from "../../../timeline/custom-markup.js";
import {
  isOneLineText,
  sharedPrefix,
  sharesMinute,
  STACK_PAGE,
  stackWindowStart,
} from "../../../timeline/custom-stacks.js";
import { humanizeLabel } from "../../../timeline/custom-summary.js";
import { formatMetaTime, formatMetaTimeSeconds } from "../../../timeline/format-meta-time.js";
import { Markdown } from "../../../timeline/markdown.js";
import type { CustomRow } from "../../../timeline/row-model.js";
import {
  CustomMarkupLine,
  CustomMessageContent,
  markupViewOf,
  withProseText,
} from "./CustomMessageRow.js";
import { RowShell } from "./RowShell.js";
import styles from "./rows.module.css";

export interface CustomStackProps {
  /** At least two same-type custom rows in order; the last is the newest. */
  members: readonly CustomRow[];
  /** Whether the log is shown: the timeline's open-state set (`isStackOpen`). */
  open: boolean;
  onToggle: (open: boolean) => void;
  /** The timeline's applied fold defaults, by member id: what a markup member shows in the log. */
  folds: ReadonlyMap<string, boolean>;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this item. `false` on the timeline's last item. */
  connector: boolean;
}

function isProseText(text: string): boolean {
  return markupView(text).kind === "prose";
}

export function CustomStack({
  members,
  open,
  onToggle,
  folds,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: CustomStackProps) {
  const [shown, setShown] = useState(STACK_PAGE);
  const prefix = useMemo(() => sharedPrefix(members, isProseText), [members]);
  const start = open ? stackWindowStart(members.length, shown) : members.length;
  // The log's rows: each member with the shared prefix taken off, read as prose whatever is left.
  const entries = useMemo(
    () =>
      open
        ? members
            .slice(start)
            .map((member, k) =>
              prefix ? withProseText(member, prefix.remainders[start + k] ?? member.text) : member,
            )
        : [],
    [open, members, prefix, start],
  );

  const newest = members[members.length - 1];
  if (!newest) return null;
  const newestView = markupViewOf(newest);
  const newestRemainder = prefix?.remainders[members.length - 1];
  const markdownProps = { assetBase, owningPaneId, workspaceCwd };

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle(!open);
    }
  }

  const closedContent = (() => {
    if (open) return null;
    if (newestView.kind !== "prose") return <CustomMarkupLine view={newestView} />;
    if (!isOneLineText(newest)) return null;
    return (
      <>
        {prefix && (
          <>
            <span className={styles.stackHeader}>
              <Markdown text={prefix.header} {...markdownProps} />
            </span>
            <span className={styles.stackDash}>—</span>
          </>
        )}
        <div className={styles.customInline}>
          <Markdown text={newestRemainder ?? newest.text} {...markdownProps} />
        </div>
      </>
    );
  })();

  const time = formatMetaTime(newest.timestamp);

  return (
    <RowShell
      disc={<Icon icon={Puzzle} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.customDisc}
      connector={connector}
    >
      <div
        className={clsx(styles.customLine, styles.customLineFold)}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        onClick={() => onToggle(!open)}
        onKeyDown={handleKeyDown}
      >
        <ChevronRight
          size={12}
          className={clsx(styles.customChevron, open && styles.customChevronOpen)}
        />
        <span className={styles.customLabel} title={newest.customType}>
          {humanizeLabel(newest.customType)}
        </span>
        {closedContent}
        <span className={styles.customChips}>
          <StatusBadge label={String(members.length)} variant="muted" />
        </span>
        {time && <span className={styles.customTime}>{time}</span>}
      </div>
      {!open && newestView.kind === "prose" && !isOneLineText(newest) && (
        <CustomMessageContent bare row={newest} open={false} {...markdownProps} />
      )}
      {open && (
        <div className={styles.stackLog}>
          {prefix && (
            <div className={clsx(styles.stackHeader, styles.stackLogHeader)}>
              <Markdown text={prefix.header} {...markdownProps} />
            </div>
          )}
          {start > 0 && (
            <button
              type="button"
              className={clsx(styles.customFootButton, styles.stackMore)}
              onClick={() => setShown(shown + STACK_PAGE)}
            >
              Show {Math.min(STACK_PAGE, start)} more
            </button>
          )}
          {entries.map((entry, k) => {
            const member = members[start + k];
            if (!member) return null;
            const entryTime = (
              sharesMinute(members, start + k) ? formatMetaTimeSeconds : formatMetaTime
            )(member.timestamp);
            return (
              <div key={member.id} className={styles.stackEntry}>
                <span className={styles.stackEntryTime}>{entryTime}</span>
                <div className={styles.stackEntryBody}>
                  <CustomMessageContent
                    bare
                    row={entry}
                    open={folds.get(member.id) ?? false}
                    {...markdownProps}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </RowShell>
  );
}
