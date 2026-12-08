/**
 * Notice row (sprint-171/task-003) — an extension `notify` call kept in the agent's transcript where
 * it happened (swe/features/extension-surfaces.md, D7). Info is muted; warning and error carry
 * their status-token rail. The text keeps its line breaks and is cut at `NOTICE_LINE_LIMIT` lines
 * behind a "Show all" toggle. Not a persisted row: `stores/notice-store.ts` owns it in memory and
 * the timeline composes it in by `createdAt` (`features/agent-ui/ask-placement.ts`).
 */

import { useState } from "react";
import { Bell, CircleAlert, TriangleAlert } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@av-pi-studio/ui-library";
import type { Notice } from "../../../stores/notice-store.js";
import { cutNotice, noticeLevel, type NoticeLevel } from "./notice-text.js";
import { RowShell } from "./RowShell.js";
import styles from "./rows.module.css";

export interface NoticeRowProps {
  notice: Notice;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

const LEVEL_ICON = { info: Bell, warning: TriangleAlert, error: CircleAlert } as const;
const LEVEL_ICON_COLOR: Record<NoticeLevel, string> = {
  info: "var(--pi-color-foregroundMuted)",
  warning: "var(--pi-color-statusWarning)",
  error: "var(--pi-color-statusDanger)",
};

export function NoticeRow({ notice, connector }: NoticeRowProps) {
  const [expanded, setExpanded] = useState(false);
  const level = noticeLevel(notice.level);
  const { text, cut } = cutNotice(notice.message, expanded);
  return (
    <RowShell
      disc={<Icon icon={LEVEL_ICON[level]} size="xs" color={LEVEL_ICON_COLOR[level]} />}
      discClassName={clsx(
        level === "warning" && styles.noticeDiscWarning,
        level === "error" && styles.noticeDiscError,
        level === "info" && styles.noticeDiscInfo,
      )}
      connector={connector}
    >
      <div
        className={clsx(
          styles.noticeBody,
          level === "warning" && styles.noticeWarning,
          level === "error" && styles.noticeError,
        )}
      >
        <div className={styles.noticeText}>{text}</div>
        {cut && (
          <button
            type="button"
            className={styles.noticeToggle}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Show less" : "Show all"}
          </button>
        )}
      </div>
    </RowShell>
  );
}
