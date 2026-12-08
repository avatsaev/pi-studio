/**
 * Tool call card (design spec § 04, sprint-059/task-004) — a kind badge + full primary field +
 * status in the header, on the shared `RowShell` rail. Expanded while the call is not
 * successfully completed (running, error, canceled) so streaming output is visible, and collapsed
 * once it completes; clicking the header overrides that default for the card's lifetime and the
 * body follows the newest output while it streams. The expanded body is an ordered list of
 * sections: input detail (`edit` diffs render through the shared `<DiffView>`; shell
 * command/path/query/url/task description render in a
 * monospace block) followed by tool output (stdout, file content, etc.), when present. Cards with
 * no expandable sections (`toolBody` → `[]`) show only the header. The virtualized timeline
 * re-measures on expand via `measureElement`, so height changes need no special handling here.
 *
 * `cursor: pointer` alone wasn't a clear enough signal that the header is clickable (user
 * feedback); `.toolHeader:hover` now lifts the header's background (the app's existing
 * theme-adaptive `foreground`-mix hover idiom), and its own bodyless-card guard
 * (`:not([aria-disabled="true"])`) means a card with nothing to expand shows no hover feedback.
 *
 * The header is a `role="button"` `div`, not a `<button>`, because the `edit`/`write` "Open"
 * control must sit beside it as a real, independently-focusable button — nesting a `<button>`
 * inside a `<button>` is invalid HTML and breaks its own click handling. `stopPropagation` on
 * Open's own handlers keeps it from also toggling the card.
 */

import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type UIEvent,
} from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { Icon, Spinner } from "@av-pi-studio/ui-library";
import { DiffView, parseDiff } from "../../files/DiffView.js";
import { openFileTab } from "../../files/open-file-tab.js";
import { resolveFileOpenTarget } from "../../../timeline/file-open-target.js";
import {
  toolIcon,
  toolBadge,
  toolBody,
  toolFilePath,
  toolPrimaryField,
  toolDiffStats,
  toolOutputLineCount,
} from "../../../timeline/tool-mapping.js";
import type { ToolRow } from "../../../timeline/row-model.js";
import { liveTail } from "../../../timeline/live-tail.js";
import { RowShell } from "./RowShell.js";
import styles from "./rows.module.css";

export interface ToolCardProps {
  row: ToolRow;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

/** First changed line of a diff plus how many more changed lines follow it — the collapsed
 * one-line teaser (design spec § 04's "+ name: …" / "… N more lines" example). Context lines
 * don't count toward "more": they're not what "changed" means to a reader skimming the card. */
function diffPreview(
  patch: string,
): { text: string; kind: "add" | "del"; moreCount: number } | null {
  const changed = parseDiff(patch).filter(
    (row): row is typeof row & { kind: "add" | "del" } => row.kind === "add" || row.kind === "del",
  );
  const first = changed[0];
  if (!first) return null;
  return { text: first.text, kind: first.kind, moreCount: changed.length - 1 };
}

function statusTrailing(row: ToolRow) {
  if (row.status === "completed") {
    return <span className={styles.toolStatusSuccess}>✓ completed</span>;
  }
  if (row.status === "error") {
    return <span className={styles.toolStatusError}>{row.statusText || "error"}</span>;
  }
  if (row.status === "canceled") {
    return <span className={styles.toolStatusUnknown}>{row.statusText || "canceled"}</span>;
  }
  // row.status === "running": the wire's free-form statusText may carry a value other than
  // "running" itself (e.g. "awaiting_approval") that the normalized enum collapses into
  // "running" — render those as plain muted text instead of a misleading spinner.
  if (row.statusText && row.statusText !== "running") {
    return <span className={styles.toolStatusUnknown}>{row.statusText}</span>;
  }
  return (
    <span className={styles.toolStatusRunning}>
      <Spinner size="xs" color="var(--pi-color-accentBright)" />
      running
    </span>
  );
}

export function ToolCard({
  row,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
}: ToolCardProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded ?? row.status !== "completed";
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);
  const badge = toolBadge(row.tool);
  const body = toolBody(row.tool);
  const hasBody = body.length > 0;
  const outputLines = toolOutputLineCount(row.tool.output);
  const filePath =
    row.tool.kind === "edit" || row.tool.kind === "write" ? toolFilePath(row.tool) : null;
  const diffStats = row.tool.kind === "edit" ? toolDiffStats(row.tool.diff) : null;
  const preview =
    row.tool.kind === "edit" && row.tool.diff && !expanded ? diffPreview(row.tool.diff) : null;

  // Follow the newest output while a call streams, unless the reader scrolled up in the body.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (el && row.status === "running" && pinnedToEnd.current) el.scrollTop = el.scrollHeight;
  }, [row.tool.output, row.status, expanded]);

  function handleBodyScroll(event: UIEvent<HTMLDivElement>) {
    const el = event.currentTarget;
    pinnedToEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
  }

  function toggle() {
    if (hasBody) setUserExpanded(!expanded);
  }

  function handleHeaderKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  }

  function handleOpen(event: MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (!filePath) return;
    const target = resolveFileOpenTarget(assetBase, owningPaneId, workspaceCwd);
    openFileTab(filePath, target.workspaceCwd, target.targetPaneId);
  }

  return (
    <RowShell
      disc={<Icon icon={toolIcon(row.tool)} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.toolDisc}
      connector={connector}
    >
      <div
        className={clsx(
          styles.toolCardBody,
          row.status === "running" && styles.toolCardBodyRunning,
          row.status === "completed" && styles.toolCardBodyCompleted,
          row.status === "error" && styles.toolCardBodyError,
          row.status === "canceled" && styles.toolCardBodyCanceled,
        )}
      >
        <div
          role="button"
          tabIndex={hasBody ? 0 : -1}
          aria-expanded={hasBody ? expanded : undefined}
          aria-disabled={!hasBody}
          className={clsx(styles.toolHeader, row.status === "running" && styles.toolHeaderRunning)}
          onClick={toggle}
          onKeyDown={handleHeaderKeyDown}
        >
          {hasBody && (
            <ChevronRight
              size={12}
              className={clsx(styles.toolChevron, expanded && styles.toolChevronOpen)}
            />
          )}
          <span
            className={styles.kindBadge}
            style={
              { "--kindToken": `var(--pi-color-${badge.token})` } as CSSProperties & {
                "--kindToken": string;
              }
            }
          >
            {badge.label}
          </span>
          <span className={styles.toolPath} title={toolPrimaryField(row.tool)}>
            {toolPrimaryField(row.tool)}
          </span>
          <span className={styles.toolTrailing}>
            {diffStats && (diffStats.added > 0 || diffStats.removed > 0) && (
              <>
                <span className={styles.toolDiffAdded}>+{diffStats.added}</span>
                <span className={styles.toolDiffRemoved}>−{diffStats.removed}</span>
              </>
            )}
            {statusTrailing(row)}
            {filePath && (
              <button
                type="button"
                className={styles.toolOpenButton}
                onClick={handleOpen}
                onKeyDown={(event) => event.stopPropagation()}
              >
                Open
                <ArrowUpRight size={10} />
              </button>
            )}
          </span>
        </div>
        {row.status === "running" && row.tool.output && !(expanded && hasBody) && (
          <pre className={clsx(styles.toolCode, styles.toolLiveTail)}>
            {liveTail(row.tool.output)}
          </pre>
        )}
        {outputLines > 0 && (
          <div className={styles.toolOutputStrip}>output · {outputLines} lines</div>
        )}
        {preview && (
          <div className={styles.toolDiffPreview}>
            <div
              className={clsx(
                styles.toolDiffPreviewLine,
                preview.kind === "add" ? styles.toolDiffPreviewAdd : styles.toolDiffPreviewDel,
              )}
            >
              {preview.text}
            </div>
            {preview.moreCount > 0 && (
              <div className={styles.toolDiffPreviewMore}>… {preview.moreCount} more lines</div>
            )}
          </div>
        )}
        {expanded && hasBody && (
          <div ref={bodyRef} className={styles.toolBody} onScroll={handleBodyScroll}>
            {body.map((section, i) =>
              section.kind === "diff" ? (
                <DiffView key={i} patch={section.patch} />
              ) : (
                <pre key={i} className={styles.toolCode}>
                  {section.text}
                </pre>
              ),
            )}
          </div>
        )}
      </div>
    </RowShell>
  );
}
