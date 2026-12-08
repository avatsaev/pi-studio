/**
 * Custom message row (swe/features/custom-message-rows.md § One custom message) — an extension's
 * `pi.sendMessage` with `display`, as one quiet line: the disc, a humanised label of `customType`
 * (the raw type as its tooltip), the content and the time at the right. No meta line.
 *
 * What follows the label depends on the shape of the text (`timeline/custom-markup.ts`):
 * - prose, one line: the text as inline markdown on the line, wrapping under it when long;
 * - prose, otherwise: the markdown body under the line;
 * - a field set (JSON object, flat XML): a title and up to three chips, opening onto a card;
 * - code (other XML, JSON arrays): `<root> · N lines`, opening onto the highlighted text.
 *
 * The line of a foldable view is a `role="button"` `div` toggled by click, Enter or Space, like the
 * tool card's header. The timeline passes its applied fold default as `open`
 * (`timeline/row-folding.ts`) and a click overrides it while the row is mounted; a caller that owns
 * the state itself (a stack) passes `onToggle` and `open` is then the whole truth.
 *
 * `CustomMessageContent` is the row without its rail; `CustomMessageRow` wraps it in `RowShell`.
 */

import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronRight, Copy, Puzzle } from "lucide-react";
import { clsx } from "clsx";
import { Icon, StatusBadge } from "@av-pi-studio/ui-library";
import { getHost } from "../../../host/install.js";
import { openFileTab } from "../../files/open-file-tab.js";
import { markupView, type MarkupView } from "../../../timeline/custom-markup.js";
import { isOneLineText } from "../../../timeline/custom-stacks.js";
import {
  classifyValue,
  humanizeLabel,
  statusTone,
  summarizeFields,
  type FieldSummary,
  type SummaryProperty,
} from "../../../timeline/custom-summary.js";
import { resolveFileOpenTarget } from "../../../timeline/file-open-target.js";
import { formatMetaTime, formatMetaTimeSeconds } from "../../../timeline/format-meta-time.js";
import { highlightToHtml } from "../../../timeline/highlight.js";
import { Markdown } from "../../../timeline/markdown.js";
import type { CustomRow as CustomRowModel } from "../../../timeline/row-model.js";
import { argumentPreview } from "../../../timeline/tool-arguments.js";
import { AttachedImages } from "./AttachedImages.js";
import { RowShell } from "./RowShell.js";
import { CopyArgumentsButton, ToolArguments } from "./ToolArguments.js";
import styles from "./rows.module.css";

/** Chips shown on a folded field-set line. */
const LINE_CHIP_LIMIT = 3;

export interface CustomMessageContentProps {
  row: CustomRowModel;
  /**
   * Whether a foldable view (a field set or code) is open: the timeline's applied fold default, or,
   * with `onToggle`, the caller's own state. Ignored for prose, which never folds.
   */
  open: boolean;
  /** Present: the caller owns the open state and a click only reports the wanted value. */
  onToggle?: (open: boolean) => void;
  assetBase?: string | null;
  owningPaneId?: string | null;
  workspaceCwd?: string | null;
  /** Without the label and the time, and without a line when it would have no content: a stack's entry. */
  bare?: boolean;
}

export interface CustomMessageRowProps extends CustomMessageContentProps {
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

const markupByRow = new WeakMap<CustomRowModel, MarkupView>();

/** The markup view of a row's text, computed once per row (the text is immutable once recorded). */
export function markupViewOf(row: CustomRowModel): MarkupView {
  let view = markupByRow.get(row);
  if (view === undefined) {
    view = markupView(row.text);
    markupByRow.set(row, view);
  }
  return view;
}

/** A field set without its id-like values: what a folded line previews when there is no title. */
function withoutIds(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => classifyValue(v) !== "id"));
}

/** What a field-set view shows: the summary, and the folded line's preview when it has no title. */
interface FieldsView {
  summary: FieldSummary;
  preview: string;
}

const fieldsByView = new WeakMap<MarkupView, FieldsView>();

function fieldsViewOf(view: Extract<MarkupView, { kind: "fields" }>): FieldsView {
  let fields = fieldsByView.get(view);
  if (fields === undefined) {
    const summary = summarizeFields(view.fields);
    fields = { summary, preview: summary.title ? "" : argumentPreview(withoutIds(view.fields)) };
    fieldsByView.set(view, fields);
  }
  return fields;
}

/**
 * The same message with another text, still read as prose: what a stack's log shows once the shared
 * prefix is taken off (a remainder is never parsed as markup).
 */
export function withProseText(row: CustomRowModel, text: string): CustomRowModel {
  const derived = { ...row, text };
  markupByRow.set(derived, { kind: "prose" });
  return derived;
}

/** The line content of a folded field set (title, chips) or a code view (`<root> · N lines`). */
export function CustomMarkupLine({ view }: { view: Exclude<MarkupView, { kind: "prose" }> }) {
  if (view.kind === "code") {
    const lines = `${view.lineCount} ${view.lineCount === 1 ? "line" : "lines"}`;
    return (
      <span className={styles.customHead}>
        <span className={styles.customHeadMono}>
          {view.language === "xml" && view.root !== undefined ? `<${view.root}>` : "JSON"}
        </span>
        <span className={styles.customHeadMuted}> · {lines}</span>
      </span>
    );
  }
  const { summary, preview } = fieldsViewOf(view);
  return (
    <>
      <span className={styles.customHead}>{summary.title?.text ?? preview}</span>
      <span className={styles.customChips}>
        {summary.chips.slice(0, LINE_CHIP_LIMIT).map((chip) => (
          <StatusBadge key={chip.name} label={chip.text} variant={chip.tone} />
        ))}
      </span>
    </>
  );
}

function CopyTextButton({ text, className }: { text: string; className: string | undefined }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await getHost().clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      await getHost().dialogs.alert("Failed to copy to clipboard.");
    }
  }
  return (
    <button type="button" className={className} onClick={copy}>
      {copied ? <Check size={10} /> : <Copy size={10} />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** The text as highlighted code. Never a markdown fence, so nothing inside it can end the block. */
function HighlightedCode({ code, language }: { code: string; language: "xml" | "json" }) {
  const [html, setHtml] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void highlightToHtml(code, language).then((result) => {
      if (!cancelled) setHtml(result);
    });
    return () => {
      cancelled = true;
    };
  }, [code, language]);

  if (html === null) {
    return (
      <div className={styles.customCode}>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    );
  }
  // Shiki's output is generated HTML from the local highlighter; `code` is escaped by it before
  // tokenizing (same trust boundary as the markdown code block).
  return <div className={styles.customCode} dangerouslySetInnerHTML={{ __html: html }} />;
}

function PropertyValue({
  property,
  onOpenPath,
}: {
  property: SummaryProperty;
  onOpenPath: (path: string) => void;
}) {
  const { kind, value } = property;
  if (kind === "chip") {
    const text = String(value);
    return <StatusBadge label={text} variant={statusTone(text)} />;
  }
  if (typeof value === "string" && value !== "") {
    if (kind === "path") {
      return (
        <button
          type="button"
          className={styles.customPath}
          title={value}
          onClick={() => onOpenPath(value)}
        >
          {value}
        </button>
      );
    }
    return (
      <span className={kind === "id" ? styles.customMono : undefined} title={value}>
        {value}
      </span>
    );
  }
  if (value === null) return <span className={styles.customMuted}>null</span>;
  return (
    <div className={styles.customArg}>
      <ToolArguments arguments={value} cuts={undefined} />
    </div>
  );
}

function FieldsCard({
  summary,
  onOpenPath,
  footer,
}: {
  summary: FieldSummary;
  onOpenPath: (path: string) => void;
  footer: ReactNode;
}) {
  return (
    <div className={styles.customCard}>
      {summary.title && <div className={styles.customCardTitle}>{summary.title.text}</div>}
      {summary.properties.length > 0 && (
        <dl className={styles.customProps}>
          {summary.properties.map((property) => (
            <PropertyRow key={property.name} property={property} onOpenPath={onOpenPath} />
          ))}
        </dl>
      )}
      {footer}
    </div>
  );
}

function PropertyRow({
  property,
  onOpenPath,
}: {
  property: SummaryProperty;
  onOpenPath: (path: string) => void;
}) {
  return (
    <>
      <dt className={styles.customPropLabel} title={property.name}>
        {property.label}
      </dt>
      <dd className={styles.customPropValue}>
        <PropertyValue property={property} onOpenPath={onOpenPath} />
      </dd>
    </>
  );
}

export function CustomMessageContent({
  row,
  open,
  onToggle,
  assetBase = null,
  owningPaneId = null,
  workspaceCwd = null,
  bare = false,
}: CustomMessageContentProps) {
  const view = useMemo(() => markupViewOf(row), [row]);
  const fields = view.kind === "fields" ? fieldsViewOf(view) : null;
  const [userOpen, setUserOpen] = useState<boolean | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [rawOpen, setRawOpen] = useState(false);

  const foldable = view.kind !== "prose";
  const expanded = foldable && (onToggle !== undefined ? open : (userOpen ?? open));
  const oneLine = view.kind === "prose" && isOneLineText(row);
  // A bare row (in a stack's log, or the body under a closed stack's line) drops the label and the
  // time; with nothing to put on its line it has no line.
  const showLine = !bare || foldable || oneLine;
  const details = row.details !== undefined && row.details !== null;
  // Details sits on the line of a one-line message and in the footer of everything else; a folded
  // view shows neither.
  const detailsVisible = details && (view.kind === "prose" || expanded);
  const time = (expanded && view.kind === "fields" ? formatMetaTimeSeconds : formatMetaTime)(
    row.timestamp,
  );

  function toggle() {
    if (onToggle !== undefined) onToggle(!expanded);
    else setUserOpen(!expanded);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggle();
    }
  }

  function openPath(path: string) {
    const target = resolveFileOpenTarget(assetBase, owningPaneId, workspaceCwd);
    openFileTab(path, target.workspaceCwd, target.targetPaneId);
  }

  const detailsButton = (className: string | undefined) => (
    <button
      type="button"
      className={className}
      aria-expanded={detailsOpen}
      onClick={() => setDetailsOpen(!detailsOpen)}
    >
      Details
    </button>
  );

  const markdown = (
    <Markdown
      text={row.text}
      assetBase={assetBase}
      owningPaneId={owningPaneId}
      workspaceCwd={workspaceCwd}
    />
  );

  const lineContent = (() => {
    if (view.kind === "prose") {
      return oneLine ? <div className={styles.customInline}>{markdown}</div> : null;
    }
    return view.kind === "fields" && expanded ? null : <CustomMarkupLine view={view} />;
  })();

  const panels = (
    <>
      {detailsVisible && detailsOpen && (
        <div className={styles.customPanel}>
          <ToolArguments arguments={row.details} cuts={row.detailsCut} />
          <CopyArgumentsButton arguments={row.details} />
        </div>
      )}
      {expanded && view.kind === "fields" && rawOpen && (
        <pre className={clsx(styles.customPanel, styles.customRaw)}>{row.text}</pre>
      )}
    </>
  );

  const footer = (
    <>
      <div className={styles.customFooter}>
        {detailsVisible && detailsButton(styles.customFootButton)}
        {expanded && view.kind === "fields" && (
          <button
            type="button"
            className={styles.customFootButton}
            aria-expanded={rawOpen}
            onClick={() => setRawOpen(!rawOpen)}
          >
            Raw text
          </button>
        )}
        <CopyTextButton
          text={row.text}
          className={clsx(styles.customFootButton, styles.customFootCopy)}
        />
      </div>
      {panels}
    </>
  );

  return (
    <>
      {showLine && (
        <div
          className={clsx(styles.customLine, foldable && styles.customLineFold)}
          {...(foldable
            ? {
                role: "button",
                tabIndex: 0,
                "aria-expanded": expanded,
                onClick: toggle,
                onKeyDown: handleKeyDown,
              }
            : {})}
        >
          {foldable && (
            <ChevronRight
              size={12}
              className={clsx(styles.customChevron, expanded && styles.customChevronOpen)}
            />
          )}
          {!bare && (
            <span className={styles.customLabel} title={row.customType}>
              {humanizeLabel(row.customType)}
            </span>
          )}
          {lineContent}
          {oneLine &&
            detailsVisible &&
            detailsButton(clsx(styles.customFootButton, styles.customLineLink))}
          {!bare && time && <span className={styles.customTime}>{time}</span>}
        </div>
      )}
      {view.kind === "prose" && !oneLine && row.text !== "" && (
        <div className={styles.customBody}>{markdown}</div>
      )}
      {expanded && fields !== null && (
        <FieldsCard summary={fields.summary} onOpenPath={openPath} footer={footer} />
      )}
      {expanded && view.kind === "code" && (
        <>
          <HighlightedCode code={row.text.trim()} language={view.language} />
          <div className={styles.customTail}>{footer}</div>
        </>
      )}
      <AttachedImages images={row.images} />
      {view.kind === "prose" && !oneLine && details && (
        <div className={styles.customTail}>{footer}</div>
      )}
      {oneLine && detailsVisible && detailsOpen && panels}
    </>
  );
}

export function CustomMessageRow({ connector, ...content }: CustomMessageRowProps) {
  return (
    <RowShell
      disc={<Icon icon={Puzzle} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={styles.customDisc}
      connector={connector}
    >
      <CustomMessageContent {...content} />
    </RowShell>
  );
}
