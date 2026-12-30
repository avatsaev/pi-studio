/**
 * Tool call card (design spec § 04, sprint-059/task-004) — a kind badge + full primary field +
 * status in the header, on the shared `RowShell` rail. Open or folded by position, not by status
 * alone (sprint-168): the timeline's fold state (`use-row-folds.ts`) holds the default of
 * `timeline/row-folding.ts` (open while running, failed, canceled or the newest item, folded once
 * something lands below; a call that just appeared at the tail is held to its header until the agent
 * pauses, the dwell), and clicking the header overrides it, also after the card unmounted and came
 * back; the body follows the newest output while it streams. The expanded body is an ordered list of
 * labelled sections (`COMMAND`/`PATH`/`DIFF`/`QUERY`, or `ARGUMENTS` as a field list for an
 * extension `tool`; then `OUTPUT`; then `IMAGES` thumbnails). `edit` diffs render through the shared
 * `<DiffView>`; the rest in a monospace block. Cards with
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
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type UIEvent,
} from "react";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { clsx } from "clsx";
import { Dialog, Icon, Spinner } from "@av-pi-studio/ui-library";
import { parseDiff } from "../../files/DiffView.js";
import { openFileTab } from "../../files/open-file-tab.js";
import { resolveFileOpenTarget } from "../../../timeline/file-open-target.js";
import {
  toolIcon,
  toolArgumentPreview,
  toolBadge,
  toolBody,
  toolFilePath,
  toolLabel,
  toolPrimaryField,
  toolDiffStats,
  toolStripText,
} from "../../../timeline/tool-mapping.js";
import type { ToolRow } from "../../../timeline/row-model.js";
import { liveTail } from "../../../timeline/live-tail.js";
import { useRowFold } from "../use-row-folds.js";
import { Collapse } from "./Collapse.js";
import { RowShell } from "./RowShell.js";
import { ToolBodySections } from "./ToolBodySections.js";
import type { QuestionnaireView } from "../../questionnaire/binding.js";
import { QuestionnaireCard } from "../../questionnaire/QuestionnaireCard.js";
import { AnsweredGroup } from "../../questionnaire/AnsweredGroup.js";
import { FigureCard } from "../../figures/FigureCard.js";
import { parseFigure } from "../../figures/figure-details.js";
import styles from "./rows.module.css";

/** Questionnaire views the timeline bound for this agent (nested calls need the same forms). */
export interface ToolCardQuestionnaire {
  agentId: string | null;
  views: ReadonlyMap<string, QuestionnaireView>;
  autoFocusRequestId: string | null;
  sessionTitle: string;
}

export interface ToolCardProps {
  row: ToolRow;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
  /** Nested calls whose parent is this row, in timeline order. */
  children?: readonly ToolRow[];
  /** All nested children by parent callId, for recursively rendering grandchildren. */
  childrenByParent?: ReadonlyMap<string, readonly ToolRow[]>;
  /** Bound questionnaires, so a nested ask_user_question renders its form in place. */
  questionnaire?: ToolCardQuestionnaire;
}

interface ToolCardContentProps {
  row: ToolRow;
  assetBase: string | null;
  owningPaneId: string | null;
  workspaceCwd: string | null;
  children?: readonly ToolRow[];
  childrenByParent?: ReadonlyMap<string, readonly ToolRow[]>;
  questionnaire?: ToolCardQuestionnaire;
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
    return <span className={styles.toolStatusMuted}>✓ completed</span>;
  }
  if (row.status === "error") {
    return <span className={styles.toolStatusError}>✕ {row.statusText || "error"}</span>;
  }
  if (row.status === "canceled") {
    return <span className={styles.toolStatusMuted}>{row.statusText || "canceled"}</span>;
  }
  // row.status === "running": the wire's free-form statusText may carry a value other than
  // "running" itself (e.g. "awaiting_approval") that the normalized enum collapses into
  // "running" — render those as plain muted text instead of a misleading spinner.
  if (row.statusText && row.statusText !== "running") {
    return <span className={styles.toolStatusMuted}>{row.statusText}</span>;
  }
  return (
    <span className={styles.toolStatusRunning}>
      <Spinner size="xs" color="var(--pi-color-accentBright)" />
      running
    </span>
  );
}

/** The last lines of a running call's output. A component so the output is only cut while the
 * tail shows (`Collapse` mounts it), not on every render of a finished card. */
function LiveTail({ output }: { output: string }) {
  return <pre className={clsx(styles.toolCode, styles.toolLiveTail)}>{liveTail(output)}</pre>;
}

function ToolCardContent({
  row,
  assetBase,
  owningPaneId,
  workspaceCwd,
  children = [],
  childrenByParent,
  questionnaire,
}: ToolCardContentProps) {
  const fold = useRowFold(row.id);
  const expanded = fold.open;
  const bodyRef = useRef<HTMLDivElement>(null);
  const pinnedToEnd = useRef(true);
  const badge = toolBadge(row.tool);
  const body = toolBody(row.tool);
  const hasBody = body.length > 0 || children.length > 0;
  const title = row.tool.kind === "tool" ? toolLabel(row.tool) : toolPrimaryField(row.tool);
  const [childrenOpen, setChildrenOpen] = useState(true);
  const strip = toolStripText(row.tool);
  const argumentPreview = toolArgumentPreview(row.tool);
  const [openedImage, setOpenedImage] = useState<string | null>(null);
  const filePath =
    row.tool.kind === "edit" || row.tool.kind === "write" ? toolFilePath(row.tool) : null;
  const diffStats = row.tool.kind === "edit" ? toolDiffStats(row.tool.diff) : null;
  // Built whether or not it shows, so a closing preview still has its content.
  const diff = row.tool.kind === "edit" ? row.tool.diff : undefined;
  const preview = useMemo(() => (diff ? diffPreview(diff) : null), [diff]);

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
    if (hasBody) fold.setOpen(!expanded);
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
    <>
      <div className={styles.toolCardBody}>
        <div
          role="button"
          tabIndex={hasBody ? 0 : -1}
          aria-expanded={hasBody ? expanded : undefined}
          aria-disabled={!hasBody}
          className={clsx(
            styles.toolHeader,
            row.status === "running" && styles.toolHeaderRunning,
            row.status === "error" && styles.toolHeaderError,
          )}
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
          <span className={styles.toolPath} title={title}>
            {title}
            {argumentPreview && <span className={styles.toolArgPreview}>{argumentPreview}</span>}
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
        <Collapse
          open={
            row.status === "running" && !!row.tool.output && !(expanded && hasBody) && !fold.held
          }
        >
          <LiveTail output={row.tool.output ?? ""} />
        </Collapse>
        {strip && <div className={styles.toolOutputStrip}>{strip}</div>}
        <Collapse open={preview !== null && !expanded}>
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
        </Collapse>
        <Collapse open={expanded && hasBody}>
          <div ref={bodyRef} className={styles.toolBody} onScroll={handleBodyScroll}>
            {children.length > 0 && (
              <section className={styles.nestedCalls}>
                <button
                  type="button"
                  className={styles.nestedToggle}
                  aria-expanded={childrenOpen}
                  onClick={() => setChildrenOpen((open) => !open)}
                >
                  <ChevronRight
                    size={12}
                    className={clsx(styles.toolChevron, childrenOpen && styles.toolChevronOpen)}
                  />
                  <span>
                    {children.length} {children.length === 1 ? "call" : "calls"}
                  </span>
                </button>
                <Collapse open={childrenOpen}>
                  <div className={styles.nestedList}>
                    {children.map((child) => (
                      <div key={child.id} className={styles.nestedCard}>
                        <NestedToolRow
                          row={child}
                          assetBase={assetBase}
                          owningPaneId={owningPaneId}
                          workspaceCwd={workspaceCwd}
                          childrenByParent={childrenByParent}
                          questionnaire={questionnaire}
                        />
                      </div>
                    ))}
                  </div>
                </Collapse>
              </section>
            )}
            <ToolBodySections sections={body} onOpenImage={setOpenedImage} />
          </div>
        </Collapse>
      </div>
      <Dialog
        open={openedImage !== null}
        onOpenChange={(open) => {
          if (!open) setOpenedImage(null);
        }}
        title="Image"
        width="auto"
        bare
        className={styles.imageDialog}
      >
        {openedImage && <img className={styles.imageDialogPreview} src={openedImage} alt="" />}
      </Dialog>
    </>
  );
}

/** One nested call: a form, an answered group or a figure when its row is one, else a card. */
function NestedToolRow({
  row,
  assetBase,
  owningPaneId,
  workspaceCwd,
  childrenByParent,
  questionnaire,
}: {
  row: ToolRow;
  assetBase: string | null;
  owningPaneId: string | null;
  workspaceCwd: string | null;
  childrenByParent?: ReadonlyMap<string, readonly ToolRow[]>;
  questionnaire?: ToolCardQuestionnaire;
}) {
  const form = questionnaire?.views.get(row.callId);
  if (form?.kind === "open" && questionnaire?.agentId != null) {
    return (
      <QuestionnaireCard
        agentId={questionnaire.agentId}
        row={row}
        view={form}
        connector={false}
        autoFocus={
          form.pending[0] !== undefined &&
          form.pending[0].entry.requestId === questionnaire.autoFocusRequestId
        }
        sessionTitle={questionnaire.sessionTitle}
      />
    );
  }
  if (form?.kind === "answered" || form?.kind === "declined") {
    return <AnsweredGroup row={row} view={form} connector={false} />;
  }
  const figure = parseFigure(row);
  if (figure !== null) {
    return (
      <FigureCard
        figure={figure}
        assetBase={assetBase}
        owningPaneId={owningPaneId}
        workspaceCwd={workspaceCwd}
        connector={false}
      />
    );
  }
  return (
    <ToolCardContent
      row={row}
      assetBase={assetBase}
      owningPaneId={owningPaneId}
      workspaceCwd={workspaceCwd}
      children={childrenByParent?.get(row.callId)}
      childrenByParent={childrenByParent}
      questionnaire={questionnaire}
    />
  );
}

export function ToolCard({
  row,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  connector,
  children,
  childrenByParent,
  questionnaire,
}: ToolCardProps) {
  return (
    <RowShell
      disc={<Icon icon={toolIcon(row.tool)} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.toolDisc}
      connector={connector}
    >
      <ToolCardContent
        row={row}
        assetBase={assetBase}
        owningPaneId={owningPaneId}
        workspaceCwd={workspaceCwd}
        children={children}
        childrenByParent={childrenByParent}
        questionnaire={questionnaire}
      />
    </RowShell>
  );
}
