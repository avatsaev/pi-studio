/**
 * AnsweredGroup — a finished, recognised `ask_user_question` call as its questions and answers, read
 * from the result's `details` (`swe/features/questionnaire-form.md` § The answered group, Q1): "✓ N
 * answered" or "Declined", one row per question, a chosen option's preview opening inline, and the
 * generic tool body (arguments and raw output) behind "Arguments & raw output".
 *
 * The group is always open: the timeline's fold rule (`timeline/row-folding.ts`) only decides whether
 * the "Arguments & raw output" part starts open, through `defaultExpanded`. The group renders no ASK
 * rows: the dialogs of the call are owned by the binding and dropped from the ask layout.
 */

import { useState, type CSSProperties } from "react";
import { ChevronRight, HelpCircle } from "lucide-react";
import { clsx } from "clsx";
import { Icon } from "@av-pi-studio/ui-library";
import { toolBadge, toolBody } from "../../timeline/tool-mapping.js";
import type { ToolRow } from "../../timeline/row-model.js";
import { useFoldOverride } from "../chat/fold-overrides.js";
import { RowShell } from "../chat/rows/RowShell.js";
import { ToolBodySections } from "../chat/rows/ToolCard.js";
import askStyles from "../agent-ui/AskCard.module.css";
import rowStyles from "../chat/rows/rows.module.css";
import { chosenPreview } from "./answer-view.js";
import type { QuestionnaireView } from "./binding.js";
import { AnswerLine } from "./QuestionnaireCard.js";
import type { Answer, Question } from "./rpiv-walker.js";
import { ASK_TOOL_NAME } from "./rpiv-walker.js";
import styles from "./AnsweredGroup.module.css";

export type FinishedQuestionnaire = Extract<QuestionnaireView, { kind: "answered" | "declined" }>;

export interface AnsweredGroupProps {
  row: ToolRow;
  view: FinishedQuestionnaire;
  /** The timeline's applied fold default for the "Arguments & raw output" part. */
  defaultExpanded: boolean;
  /** Draw the rail connector below this row. `false` on the timeline's last row. */
  connector: boolean;
}

function noop(): void {}

export function AnsweredGroup({ row, view, defaultExpanded, connector }: AnsweredGroupProps) {
  const [userExpanded, setUserExpanded] = useFoldOverride(row.id);
  const [openPreviews, setOpenPreviews] = useState<ReadonlySet<number>>(new Set());
  const rawOpen = userExpanded ?? defaultExpanded;
  const answered = view.kind === "answered" ? view.answers.filter((a) => a !== null).length : 0;
  const sections = toolBody(row.tool);
  const badge = toolBadge(row.tool);

  function togglePreview(index: number): void {
    setOpenPreviews((open) => {
      const next = new Set(open);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }

  return (
    <RowShell
      disc={<Icon icon={HelpCircle} size="xs" color="var(--pi-color-foregroundMuted)" />}
      discClassName={askStyles.askDiscInert}
      connector={connector}
    >
      <div className={styles.group}>
        <div className={styles.header}>
          <span
            className={rowStyles.kindBadge}
            style={
              { "--kindToken": `var(--pi-color-${badge.token})` } as CSSProperties & {
                "--kindToken": string;
              }
            }
          >
            {badge.label}
          </span>
          <span className={styles.toolName}>{ASK_TOOL_NAME}</span>
          <span
            className={clsx(styles.outcome, view.kind === "answered" && styles.outcomeAnswered)}
          >
            {view.kind === "answered" ? `✓ ${answered} answered` : "Declined"}
          </span>
        </div>
        {view.kind === "answered" && (
          <div className={styles.rows}>
            {view.questions.map((question, i) => (
              <QuestionRow
                key={i}
                question={question}
                index={i}
                answer={view.answers[i] ?? null}
                previewOpen={openPreviews.has(i)}
                onTogglePreview={() => togglePreview(i)}
              />
            ))}
          </div>
        )}
        {sections.length > 0 && (
          <div className={styles.rawArea}>
            <button
              type="button"
              className={styles.rawToggle}
              aria-expanded={rawOpen}
              onClick={() => setUserExpanded(!rawOpen)}
            >
              <ChevronRight
                size={12}
                className={clsx(rowStyles.toolChevron, rawOpen && rowStyles.toolChevronOpen)}
              />
              Arguments &amp; raw output
            </button>
            {rawOpen && (
              <div className={rowStyles.toolBody}>
                <ToolBodySections sections={sections} onOpenImage={noop} />
              </div>
            )}
          </div>
        )}
      </div>
    </RowShell>
  );
}

function QuestionRow({
  question,
  index,
  answer,
  previewOpen,
  onTogglePreview,
}: {
  question: Question;
  index: number;
  answer: Answer | null;
  previewOpen: boolean;
  onTogglePreview: () => void;
}) {
  const preview = answer === null ? null : chosenPreview(question, answer);
  return (
    <div className={styles.row}>
      <span className={styles.rowHeader}>
        {question.header !== "" ? question.header : `Question ${index + 1}`}
      </span>
      <span className={styles.rowQuestion}>{question.question}</span>
      <span className={styles.rowAnswer}>
        {answer === null ? (
          <span className={styles.noAnswer}>no answer</span>
        ) : (
          <AnswerLine answer={answer} />
        )}
        {preview !== null && (
          <button
            type="button"
            className={styles.previewToggle}
            aria-expanded={previewOpen}
            onClick={onTogglePreview}
          >
            preview {previewOpen ? "▾" : "▸"}
          </button>
        )}
      </span>
      {preview !== null && previewOpen && (
        <pre className={styles.previewBody}>
          {preview.text}
          {preview.cut && <span className={styles.previewCut}>{"\n… preview shortened"}</span>}
        </pre>
      )}
    </div>
  );
}
