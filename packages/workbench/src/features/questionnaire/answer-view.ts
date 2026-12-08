/**
 * How an answer is told in words, for the form's tabs and Review (and the answered group): the chosen
 * option labels apart from the text the person typed, so the view can quote the typed part.
 */

import type { Answer, Question } from "./rpiv-walker.js";

export interface AnswerText {
  /** The chosen option labels, joined with ", "; empty for an own-text answer or an empty selection. */
  readonly labels: string;
  /** The text the person typed; empty when none. */
  readonly typed: string;
}

export function answerText(answer: Answer): AnswerText {
  switch (answer.kind) {
    case "option":
      return { labels: answer.label, typed: "" };
    case "custom":
      return { labels: "", typed: answer.text };
    case "multi":
      return { labels: answer.labels.join(", "), typed: answer.text };
  }
}

/** One line for a tab chip: labels, then the typed text after a comma. Empty for an empty selection. */
export function answerSummary(answer: Answer): string {
  const { labels, typed } = answerText(answer);
  return labels !== "" && typed !== "" ? `${labels}, ${typed}` : `${labels}${typed}`;
}

export interface ChosenPreview {
  readonly text: string;
  /** The daemon cut the preview text (it ends early). */
  readonly cut: boolean;
}

/**
 * The preview of the option an answer chose, for "preview ▸": the option's own preview from the call's
 * arguments, else the one the result's `details` carry. When the arguments' copy was cut and the
 * result's was not, the whole one wins. `null` for any other kind of answer or an option without one.
 */
export function chosenPreview(question: Question, answer: Answer): ChosenPreview | null {
  if (answer.kind !== "option") return null;
  const option = question.options.find((o) => o.label === answer.label);
  const fromArguments =
    option?.preview !== undefined ? { text: option.preview, cut: option.previewCut } : null;
  const fromDetails =
    answer.preview !== undefined ? { text: answer.preview, cut: answer.previewCut === true } : null;
  if (fromArguments !== null && (!fromArguments.cut || fromDetails === null || fromDetails.cut)) {
    return fromArguments;
  }
  return fromDetails;
}
