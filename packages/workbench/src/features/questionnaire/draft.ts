/**
 * The draft of one `ask_user_question` call: what the person has chosen so far, per question, before
 * Submit sends anything (`swe/features/questionnaire-form.md` § The form, Q5). Pure and immutable: every
 * update returns a new value, so the page-lifetime store can hold it as is.
 *
 * - Single-select: an option index, or an own text. An option wins when both are set; typing a
 *   non-blank own text clears the option (the form's "typing selects it").
 * - Multi-select: the checked option indexes (ascending, unique) plus an optional own text that is
 *   added to the checked options.
 */

import type { Answer, Question } from "./rpiv-walker.js";

export interface SingleDraft {
  readonly multi: false;
  /** Index into the question's options, or `null` when none is chosen. */
  readonly option: number | null;
  /** Own text; kept in the field even while an option is chosen, used only when `option` is `null`. */
  readonly own: string;
}

export interface MultiDraft {
  readonly multi: true;
  /** Checked option indexes, ascending and unique. */
  readonly checked: readonly number[];
  readonly own: string;
}

export type QuestionDraft = SingleDraft | MultiDraft;

/** One entry per question, in question order. */
export type Draft = readonly QuestionDraft[];

export function emptyQuestionDraft(question: Question): QuestionDraft {
  return question.multiSelect
    ? { multi: true, checked: [], own: "" }
    : { multi: false, option: null, own: "" };
}

export function emptyDraft(questions: readonly Question[]): Draft {
  return questions.map(emptyQuestionDraft);
}

export function isBlank(text: string): boolean {
  return text.trim() === "";
}

/** Chooses a single-select option; the own text stays in its field but no longer counts. */
export function chooseOption(draft: SingleDraft, index: number): SingleDraft {
  return { ...draft, option: index };
}

/** Clears the single-select radio, so the own text (if any) is the answer. */
export function chooseOwn(draft: SingleDraft): SingleDraft {
  return { ...draft, option: null };
}

/** Checks or unchecks a multi-select option. */
export function toggleChecked(draft: MultiDraft, index: number): MultiDraft {
  const checked = draft.checked.includes(index)
    ? draft.checked.filter((i) => i !== index)
    : [...draft.checked, index].toSorted((a, b) => a - b);
  return { ...draft, checked };
}

/** Types in the own-answer field: on a single-select question a non-blank text selects it. */
export function typeOwn(draft: QuestionDraft, text: string): QuestionDraft {
  if (draft.multi) return { ...draft, own: text };
  return { ...draft, own: text, option: isBlank(text) ? draft.option : null };
}

/**
 * A question is complete when a single-select has an option or a non-blank own text; a multi-select
 * always is (an empty selection is a valid answer, as in rpiv). A draft of the wrong shape for the
 * question is never complete.
 */
export function isComplete(question: Question, draft: QuestionDraft): boolean {
  if (question.multiSelect !== draft.multi) return false;
  if (draft.multi) return draft.checked.every((i) => i >= 0 && i < question.options.length);
  if (draft.option !== null) return draft.option >= 0 && draft.option < question.options.length;
  return !isBlank(draft.own);
}

/** True when every question has a complete draft: what enables Submit. */
export function isDraftComplete(questions: readonly Question[], draft: Draft): boolean {
  return questions.every((q, i) => {
    const d = draft[i];
    return d !== undefined && isComplete(q, d);
  });
}

/** The answer a complete draft stands for, in the shape of a finished call's answer; `null` if incomplete. */
export function draftAnswer(question: Question, draft: QuestionDraft): Answer | null {
  if (!isComplete(question, draft)) return null;
  if (draft.multi) {
    return {
      kind: "multi",
      labels: draft.checked.map((i) => question.options[i]!.label),
      text: draft.own.trim(),
    };
  }
  if (draft.option !== null) {
    const option = question.options[draft.option]!;
    return {
      kind: "option",
      label: option.label,
      ...(option.preview !== undefined ? { preview: option.preview } : {}),
      ...(option.previewCut ? { previewCut: true } : {}),
    };
  }
  return { kind: "custom", text: draft.own.trim() };
}
