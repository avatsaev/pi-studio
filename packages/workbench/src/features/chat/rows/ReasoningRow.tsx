/**
 * Reasoning row (design spec § 04, sprint-059/task-003; sprint-168/task-003) — a muted disclosure
 * line (chevron, `Thinking`/`Thinking…`, line count, time) that opens onto the markdown on a faint
 * `surface2` tint, on the shared `RowShell` rail with the muted `Brain` disc. It folds by the same
 * rule as a tool call (`timeline/row-folding.ts`): the timeline passes the applied default as
 * `defaultExpanded`, and a click overrides it for as long as the row is mounted. Renders live
 * markdown while streaming, same split-by-block path and rationale as `AssistantRow`.
 *
 * The header is a `role="button"` `div` toggled by click, Enter or Space, like the tool card's. A
 * row with no text has nothing to open: chevron hidden, not focusable.
 */

import { useState, type KeyboardEvent } from "react";
import { Brain, ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@av-pi-studio/ui-library";
import { formatMetaTime } from "../../../timeline/format-meta-time.js";
import type { ReasoningRow as ReasoningRowModel } from "../../../timeline/row-model.js";
import { Markdown, StreamingMarkdown } from "../../../timeline/markdown.js";
import { toolOutputLineCount } from "../../../timeline/tool-mapping.js";
import { reasoningHeaderLabel } from "./reasoning-header.js";
import { RowShell } from "./RowShell.js";
import shellStyles from "./RowShell.module.css";
import styles from "./rows.module.css";

export interface ReasoningRowProps {
  row: ReasoningRowModel;
  /** The timeline's applied fold default for this row (`timeline/row-folding.ts`). */
  defaultExpanded: boolean;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

export function ReasoningRow({
  row,
  defaultExpanded,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: ReasoningRowProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const hasBody = row.text.trim() !== "";
  const expanded = hasBody && (userExpanded ?? defaultExpanded);
  const time = formatMetaTime(row.timestamp);

  function toggle() {
    if (hasBody) setUserExpanded(!expanded);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  }

  return (
    <RowShell
      disc={<Icon icon={Brain} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.reasoningDisc}
      connector={connector}
    >
      <div
        role="button"
        tabIndex={hasBody ? 0 : -1}
        aria-expanded={hasBody ? expanded : undefined}
        aria-disabled={!hasBody}
        className={styles.reasoningHeader}
        onClick={toggle}
        onKeyDown={handleKeyDown}
      >
        {hasBody && (
          <ChevronRight
            size={12}
            className={clsx(styles.reasoningChevron, expanded && styles.reasoningChevronOpen)}
          />
        )}
        <span>{reasoningHeaderLabel(row.streaming, toolOutputLineCount(row.text))}</span>
        {time && <span className={shellStyles.metaTime}> · {time}</span>}
      </div>
      {expanded && (
        <div className={styles.reasoningBody}>
          {row.streaming ? (
            <StreamingMarkdown
              text={row.text}
              owningPaneId={owningPaneId}
              workspaceCwd={workspaceCwd}
            />
          ) : (
            <Markdown text={row.text} owningPaneId={owningPaneId} workspaceCwd={workspaceCwd} />
          )}
        </div>
      )}
    </RowShell>
  );
}
