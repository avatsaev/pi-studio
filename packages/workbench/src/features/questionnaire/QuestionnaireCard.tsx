/**
 * QuestionnaireCard — a running, recognised `ask_user_question` call as one form, in place of its tool
 * card and dialog cards (`swe/features/questionnaire-form.md` § The form). Tabs (one per question, then
 * Review), radio and checkbox rows, an own-answer field, a preview pane, Back/Next, Review with Change
 * links, Decline, and the states around Submit.
 *
 * **Nothing reaches the extension until Submit.** The draft, the active tab and the submit state live in
 * `draft-store.ts` (the virtualiser unmounts this component when it scrolls away); `submit-runner.ts`
 * answers rpiv's dialogs one after another from the draft. This component only draws and edits the draft.
 *
 * Keyboard (§ The form): native radio/checkbox keys inside the options; Enter goes Next (Submit on Review),
 * except on a button or link; Esc arms Decline, a second Esc declines. Both are asserted at the card, like
 * `AskCard`'s Esc: `use-shortcuts.ts` listens on `document`, so every handled Esc stops propagation.
 */

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { ArrowLeft, ArrowRight, HelpCircle, Pencil } from "lucide-react";
import { clsx } from "clsx";
import { Button, Icon, Spinner, TextInput } from "@av-pi-studio/ui-library";
import type { ToolRow } from "../../timeline/row-model.js";
import { RowShell } from "../chat/rows/RowShell.js";
import askStyles from "../agent-ui/AskCard.module.css";
import { pressEscape, type Hint } from "../agent-ui/keyboard.js";
import { answerSummary, answerText } from "./answer-view.js";
import type { QuestionnaireView } from "./binding.js";
import type { Draft, QuestionDraft } from "./draft.js";
import {
  chooseOption,
  chooseOwn,
  draftAnswer,
  isBlank,
  isDraftComplete,
  toggleChecked,
  typeOwn,
} from "./draft.js";
import type { CallInit, SubmitState } from "./draft-store.js";
import { fitDraft, useCallState, useQuestionnaireStore } from "./draft-store.js";
import { enterKeyAction, formHint } from "./form-keys.js";
import { formStatus, hasPreviews, isEditable, previewIndex } from "./form-state.js";
import type { Answer, Question } from "./rpiv-walker.js";
import { ASK_TOOL_NAME } from "./rpiv-walker.js";
import { declineQuestionnaire, submitQuestionnaire } from "./submit-runner.js";
import styles from "./QuestionnaireCard.module.css";

export type OpenQuestionnaire = Extract<QuestionnaireView, { kind: "open" }>;

export interface QuestionnaireCardProps {
  agentId: string;
  row: ToolRow;
  view: OpenQuestionnaire;
  /** Draw the rail connector below this card. `false` on the timeline's last row. */
  connector: boolean;
  /** The form's first owned dialog is the timeline's first pending one in the active session and focused pane. */
  autoFocus: boolean;
  sessionTitle: string;
}

const IDLE: SubmitState = { kind: "idle" };

function tabLabel(question: Question, index: number): string {
  return question.header !== "" ? question.header : `Question ${index + 1}`;
}

function editCall(
  agentId: string,
  callId: string,
  init: CallInit,
  change: (draft: Draft) => Draft,
): void {
  useQuestionnaireStore
    .getState()
    .update(agentId, callId, init, (state) => ({ ...state, draft: change(state.draft) }));
}

function showTab(agentId: string, callId: string, init: CallInit, active: number): void {
  useQuestionnaireStore.getState().update(agentId, callId, init, (state) => ({ ...state, active }));
}

/** Focuses the chosen option, else the first control of a question body. */
function focusBody(body: HTMLElement | null): void {
  const target =
    body?.querySelector<HTMLElement>('input[type="radio"]:checked') ??
    body?.querySelector<HTMLElement>(
      'input[type="radio"], input[type="checkbox"], input:not([type])',
    );
  target?.focus();
}

export function QuestionnaireCard({
  agentId,
  row,
  view,
  connector,
  autoFocus,
  sessionTitle,
}: QuestionnaireCardProps) {
  const { questions, sentBefore } = view;
  const callId = row.callId;
  const total = questions.length;
  const init: CallInit = { questions, seenSent: sentBefore };
  const state = useCallState(agentId, callId);
  const draft = fitDraft(questions, state?.draft);
  const submit = state?.submit ?? IDLE;
  const active = Math.min(state?.active ?? view.current, total);
  const onReview = active === total;
  const first = view.pending[0];
  const statusInput = {
    submit,
    sentBefore,
    seenSent: state?.seenSent ?? sentBefore,
    total,
    hasPending: first !== undefined,
    answerable: first !== undefined && view.pending.every((p) => p.entry.answerable),
  };
  const status = formStatus(statusInput);
  const editable = isEditable(status);
  const ready = status.kind === "ready";
  const lit = ready || status.kind === "reconnecting";
  const canSubmit =
    status.kind === "ready" &&
    isDraftComplete(questions.slice(sentBefore), draft.slice(sentBefore));
  const canDecline = status.kind === "ready" && first !== undefined;

  // Record how far the extension was when this window first saw the form: dialogs that resolve
  // after that without this window sending mean another window is answering.
  const known = state !== undefined;
  useEffect(() => {
    if (!known) useQuestionnaireStore.getState().update(agentId, callId, init, (s) => s);
  }, [known, agentId, callId]);

  const [armed, setArmed] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const primaryRef = useRef<HTMLButtonElement | null>(null);
  const declineRef = useRef<HTMLButtonElement | null>(null);

  // Initial focus under the same rule as the first pending ask card: never over text the person is
  // typing elsewhere (an empty, resting composer does not count).
  useEffect(() => {
    if (!autoFocus || !ready) return;
    const focused = document.activeElement;
    const editingElsewhere =
      (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement) &&
      focused.value.length > 0 &&
      !cardRef.current?.contains(focused);
    if (editingElsewhere) return;
    if (onReview) primaryRef.current?.focus();
    else focusBody(bodyRef.current);
  }, [autoFocus, ready]);

  // Moving between tabs from inside the card keeps focus inside it, on the new question's options
  // (or Review's Submit), so Enter keeps going Next. Whether focus was inside is read in `go`, before
  // the old question unmounts and takes the focused control with it.
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (onReview) primaryRef.current?.focus();
    else focusBody(bodyRef.current);
  }, [active, onReview]);

  function go(index: number): void {
    const target = Math.max(0, Math.min(index, total));
    if (target === active) return;
    refocus.current = cardRef.current?.contains(document.activeElement) ?? false;
    showTab(agentId, callId, init, target);
  }

  function send(): void {
    if (canSubmit) void submitQuestionnaire(agentId, callId, questions, sentBefore);
  }

  function decline(): void {
    if (first === undefined || !canDecline) return;
    void declineQuestionnaire(
      agentId,
      callId,
      questions,
      statusInput.seenSent,
      first.entry.requestId,
    );
  }

  function handleKeyDown(ev: ReactKeyboardEvent<HTMLDivElement>): void {
    if (ev.key === "Escape") {
      if (!canDecline) return;
      ev.preventDefault();
      ev.stopPropagation();
      const result = pressEscape(armed);
      setArmed(result.armed);
      if (result.resolve) decline();
      else declineRef.current?.focus();
      return;
    }
    const action = enterKeyAction({
      key: ev.key,
      modified: ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey,
      composing: ev.nativeEvent.isComposing,
      onControl: (ev.target as HTMLElement).closest("button, a") !== null,
      editable,
      review: onReview,
      canSubmit,
    });
    if (action === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (action === "submit") send();
    else go(active + 1);
  }

  // A click on the card's own padding or text has to leave focus inside it: Esc and Enter belong to
  // the card only while focus is. `tabIndex={-1}` makes that possible without adding a Tab stop.
  function handleMouseDown(ev: ReactMouseEvent<HTMLDivElement>): void {
    if ((ev.target as HTMLElement).closest("button, input, textarea, a, select")) return;
    if (cardRef.current?.contains(document.activeElement)) return;
    cardRef.current?.focus();
  }

  const recovered = view.recovered && status.kind === "ready";
  const tone =
    status.kind === "ready" ? (onReview ? "review before sending" : "waiting for you") : null;

  return (
    <RowShell
      disc={
        <Icon
          icon={HelpCircle}
          size="xs"
          color={lit ? "var(--pi-color-statusWarning)" : "var(--pi-color-foregroundMuted)"}
        />
      }
      discClassName={lit ? askStyles.askDisc : askStyles.askDiscInert}
      connector={connector}
    >
      <div
        ref={cardRef}
        className={clsx(styles.card, lit && styles.cardLit)}
        role="group"
        aria-label={`Questions in ${sessionTitle}`}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        onMouseDown={handleMouseDown}
        onBlur={(ev) => {
          if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setArmed(false);
        }}
      >
        <div className={styles.header}>
          <span
            className={clsx(askStyles.askBadge, !lit && askStyles.askBadgeNeutral)}
            aria-hidden="true"
          >
            ASK
          </span>
          <span className={styles.count}>
            {total} {total === 1 ? "question" : "questions"}
          </span>
          <span className={styles.toolName}>{ASK_TOOL_NAME}</span>
          {recovered ? (
            <span className={askStyles.recoveredChip}>still waiting</span>
          ) : (
            <span className={clsx(styles.headerStatus, lit && styles.headerStatusLit)}>
              {tone ?? status.text}
            </span>
          )}
        </div>
        <div className={styles.tabs} role="tablist" aria-label="Questions">
          {questions.map((q, i) => (
            <Tab
              key={i}
              question={q}
              index={i}
              selected={active === i}
              sent={i < sentBefore}
              answer={i < sentBefore ? null : draftAnswer(q, draft[i] as QuestionDraft)}
              onSelect={() => go(i)}
            />
          ))}
          <button
            type="button"
            role="tab"
            aria-selected={onReview}
            className={clsx(styles.tab, styles.tabReview, onReview && styles.tabActive)}
            onClick={() => go(total)}
          >
            Review
          </button>
        </div>
        <div ref={bodyRef} className={styles.body} role="tabpanel">
          {onReview ? (
            <ReviewList
              questions={questions}
              draft={draft}
              sentBefore={sentBefore}
              editable={editable}
              onChange={go}
            />
          ) : active < sentBefore ? (
            <SentQuestion question={questions[active] as Question} />
          ) : (
            <QuestionBody
              key={active}
              groupName={`${callId}-q${active}`}
              question={questions[active] as Question}
              draft={draft[active] as QuestionDraft}
              disabled={!editable}
              onChange={(next) =>
                editCall(agentId, callId, init, (d) =>
                  d.map((old, i) => (i === active ? next : old)),
                )
              }
            />
          )}
        </div>
        <div className={styles.footer}>
          {status.kind === "ready" ||
          status.kind === "reconnecting" ||
          status.kind === "waiting" ? (
            <>
              <Button
                ref={declineRef}
                size="xs"
                variant="secondary"
                disabled={!canDecline}
                onClick={decline}
              >
                Decline
              </Button>
              <FormHint hint={formHint(armed, onReview)} note={status.text} />
              <Button
                size="xs"
                variant="secondary"
                disabled={active === 0}
                leftIcon={<ArrowLeft size={12} />}
                onClick={() => go(active - 1)}
              >
                Back
              </Button>
              {onReview ? (
                <Button
                  ref={primaryRef}
                  size="xs"
                  variant="default"
                  disabled={!canSubmit}
                  onClick={send}
                >
                  Submit answers
                </Button>
              ) : (
                <Button
                  ref={primaryRef}
                  size="xs"
                  variant="default"
                  trailing={<ArrowRight size={12} />}
                  onClick={() => go(active + 1)}
                >
                  Next
                </Button>
              )}
            </>
          ) : (
            <p className={styles.statusLine} role="status">
              {status.kind === "busy" && status.text !== "Answers sent" && (
                <Spinner size="xs" aria-label={status.text ?? ""} />
              )}
              {status.text}
            </p>
          )}
        </div>
      </div>
    </RowShell>
  );
}

// ─── Tabs ────────────────────────────────────────────────────────────────────────────────────────

function Tab({
  question,
  index,
  selected,
  sent,
  answer,
  onSelect,
}: {
  question: Question;
  index: number;
  selected: boolean;
  sent: boolean;
  answer: Answer | null;
  onSelect: () => void;
}) {
  const summary = answer === null ? "" : answerSummary(answer);
  // An untouched multi-select is complete (nothing selected is an answer) but not worth a tick.
  const done = sent || summary !== "";
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={clsx(styles.tab, selected && styles.tabActive, done && styles.tabDone)}
      onClick={onSelect}
    >
      <span className={styles.tabMark}>{done ? "✓" : index + 1}</span>
      <span className={styles.tabLabel}>{tabLabel(question, index)}</span>
      {sent && <span className={styles.tabAnswer}>· Sent</span>}
      {summary !== "" && <span className={styles.tabAnswer}>· {summary}</span>}
    </button>
  );
}

// ─── A question ──────────────────────────────────────────────────────────────────────────────────

function SentQuestion({ question }: { question: Question }) {
  return (
    <>
      <p className={styles.questionText}>{question.question}</p>
      <p className={styles.note}>Sent to the extension. It can't be changed here.</p>
    </>
  );
}

function QuestionBody({
  groupName,
  question,
  draft,
  disabled,
  onChange,
}: {
  groupName: string;
  question: Question;
  draft: QuestionDraft;
  disabled: boolean;
  onChange: (next: QuestionDraft) => void;
}) {
  const [focused, setFocused] = useState<number | null>(null);
  const chosen = draft.multi ? null : draft.option;
  const shown = previewIndex(question, chosen, focused);
  const previewOption = shown === null ? undefined : question.options[shown];
  const ownSelected = !draft.multi && draft.option === null && !isBlank(draft.own);

  return (
    <>
      <p className={styles.questionText}>{question.question}</p>
      {question.multiSelect && <p className={styles.note}>Select all that apply.</p>}
      <div className={clsx(styles.question, hasPreviews(question) && styles.questionWithPreview)}>
        <div
          className={styles.options}
          role={draft.multi ? "group" : "radiogroup"}
          aria-label={question.question}
        >
          {question.options.map((option, i) => {
            const checked = draft.multi ? draft.checked.includes(i) : draft.option === i;
            return (
              <label
                key={i}
                className={clsx(
                  styles.option,
                  checked && styles.optionChecked,
                  disabled && styles.optionDisabled,
                )}
                onMouseEnter={() => setFocused(i)}
              >
                <input
                  type={draft.multi ? "checkbox" : "radio"}
                  name={groupName}
                  className={styles.optionInput}
                  checked={checked}
                  disabled={disabled}
                  onFocus={() => setFocused(i)}
                  onChange={() =>
                    onChange(draft.multi ? toggleChecked(draft, i) : chooseOption(draft, i))
                  }
                />
                <span className={styles.optionText}>
                  <span className={clsx(styles.optionLabel, checked && styles.optionLabelChecked)}>
                    {option.label}
                  </span>
                  <span className={styles.optionDescription}>{option.description}</span>
                </span>
              </label>
            );
          })}
          <div
            className={clsx(
              styles.option,
              styles.ownRow,
              ownSelected && styles.optionChecked,
              disabled && styles.optionDisabled,
            )}
          >
            <Icon icon={Pencil} size="xs" color="var(--pi-color-foregroundMuted)" />
            <TextInput
              className={styles.ownInput}
              value={draft.own}
              disabled={disabled}
              placeholder={draft.multi ? "Add your own answer…" : "Type your own answer…"}
              aria-label="Your own answer"
              onFocus={() => {
                // Choosing the own answer clears the radio, but only once it has text: an empty field
                // taking focus must not throw away the option already chosen.
                if (!draft.multi && !isBlank(draft.own)) onChange(chooseOwn(draft));
              }}
              onChange={(e) => onChange(typeOwn(draft, e.target.value))}
            />
          </div>
        </div>
        {hasPreviews(question) && <PreviewPane option={previewOption} />}
      </div>
    </>
  );
}

function PreviewPane({ option }: { option: Question["options"][number] | undefined }) {
  return (
    <aside className={styles.preview} aria-label="Preview">
      <div className={styles.previewHeader}>PREVIEW{option ? ` · ${option.label}` : ""}</div>
      {option?.preview !== undefined ? (
        <pre className={styles.previewBody}>
          {option.preview}
          {option.previewCut && (
            <span className={styles.previewCut}>{"\n… preview shortened"}</span>
          )}
        </pre>
      ) : (
        <p className={styles.previewEmpty}>No preview for this option.</p>
      )}
    </aside>
  );
}

// ─── Review ──────────────────────────────────────────────────────────────────────────────────────

/** An answer in words: option labels in the foreground colour, typed text quoted in italics with a muted "typed". */
export function AnswerLine({ answer }: { answer: Answer }) {
  const { labels, typed } = answerText(answer);
  if (labels === "" && typed === "")
    return <span className={styles.answerNone}>nothing selected</span>;
  // A text the daemon cut ends with an ellipsis, inside the quotes.
  const cut = answer.kind !== "option" && answer.cut === true ? "…" : "";
  return (
    <span className={styles.answer}>
      {labels !== "" && <span className={styles.answerLabels}>{labels}</span>}
      {labels !== "" && typed !== "" && ", "}
      {typed !== "" && (
        <>
          <span className={styles.answerTyped}>
            “{typed}
            {cut}”
          </span>
          <span className={styles.answerTypedTag}>typed</span>
        </>
      )}
    </span>
  );
}

function ReviewList({
  questions,
  draft,
  sentBefore,
  editable,
  onChange,
}: {
  questions: readonly Question[];
  draft: Draft;
  sentBefore: number;
  editable: boolean;
  onChange: (index: number) => void;
}) {
  return (
    <div className={styles.review}>
      {questions.map((q, i) => {
        const sent = i < sentBefore;
        const answer = sent ? null : draftAnswer(q, draft[i] as QuestionDraft);
        return (
          <div key={i} className={styles.reviewRow}>
            <div className={styles.reviewQuestion}>
              <span className={styles.reviewHeader}>{tabLabel(q, i)}</span>
              <span className={styles.reviewText}>{q.question}</span>
            </div>
            <div className={styles.reviewAnswer}>
              {sent ? (
                <span className={styles.answerNone}>Sent</span>
              ) : answer !== null ? (
                <AnswerLine answer={answer} />
              ) : (
                <span className={styles.answerMissing}>Not answered</span>
              )}
            </div>
            {!sent && (
              <button
                type="button"
                className={styles.changeLink}
                disabled={!editable}
                onClick={() => onChange(i)}
              >
                Change
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Footer hint ─────────────────────────────────────────────────────────────────────────────────

function FormHint({ hint, note }: { hint: Hint; note: string | null }) {
  if (note !== null) return <p className={styles.hint}>{note}</p>;
  if (hint.kind === "warning")
    return <p className={clsx(styles.hint, styles.hintWarning)}>{hint.text}</p>;
  return (
    <p className={styles.hint}>
      {hint.segments.map((segment, i) => (
        <span key={segment.label} className={styles.hintSegment}>
          {i > 0 && <span className={askStyles.hintSep}>·</span>}
          <span className={askStyles.hintKey}>{segment.key}</span>
          {segment.label}
        </span>
      ))}
    </p>
  );
}
