/**
 * Custom message row (sprint-169/task-006) — an extension's `pi.sendMessage` with `display`, shown
 * the way Pi's TUI default does: a muted monospace `[customType]` caption above the content. The
 * text renders as markdown through the shared timeline renderer (same asset-base, pane and cwd
 * wiring as `AssistantRow`), images as on a user message. It is never folded.
 */

import { Puzzle } from "lucide-react";
import { Icon } from "@av-pi-studio/ui-library";
import { formatMetaTime } from "../../../timeline/format-meta-time.js";
import { Markdown } from "../../../timeline/markdown.js";
import type { CustomRow as CustomRowModel } from "../../../timeline/row-model.js";
import { AttachedImages } from "./AttachedImages.js";
import { RowShell } from "./RowShell.js";
import shellStyles from "./RowShell.module.css";
import styles from "./rows.module.css";

export interface CustomMessageRowProps {
  row: CustomRowModel;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

export function CustomMessageRow({
  row,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: CustomMessageRowProps) {
  const time = formatMetaTime(row.timestamp);
  return (
    <RowShell
      disc={<Icon icon={Puzzle} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.customDisc}
      connector={connector}
      meta={
        <>
          <span className={styles.customLabel}>[{row.customType}]</span>
          {time && <span className={shellStyles.metaTime}> · {time}</span>}
        </>
      }
    >
      {row.text !== "" && (
        <div className={styles.customBody}>
          <Markdown
            text={row.text}
            assetBase={assetBase}
            owningPaneId={owningPaneId}
            workspaceCwd={workspaceCwd}
          />
        </div>
      )}
      <AttachedImages images={row.images} />
    </RowShell>
  );
}
