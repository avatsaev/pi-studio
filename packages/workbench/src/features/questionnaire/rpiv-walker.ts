/**
 * The mirror of `@juicesharp/rpiv-ask-user-question` 2.16.0's RPC walker, as pure functions
 * (`swe/features/questionnaire-form.md` § The mirror). Source files mirrored:
 * `rpc-fallback.ts` (dialog titles, option lines, the sentinel row, the multi-select input and how
 * its reply is parsed), `tool/types.ts` (argument and result shapes), `tool/normalize-params.ts`
 * (line-terminator normalisation), `tool/response-envelope.ts` (what `details` holds on a decline).
 *
 * This is a deliberate copy of something outside the repo. Re-check it against the package source on
 * every rpiv-ask-user-question bump (the `core` pack is unpinned, so it can change without a repo
 * change). Drift fails closed: a dialog that no longer matches is simply not owned, so today's ask
 * cards render; `details` that no longer parse give the generic tool card.
 */

import type { AgentUiResponse, ArgumentsCut, ToolCallDetail } from "@av-pi-studio/protocol";
import type { QuestionDraft } from "./draft.js";
import { isBlank } from "./draft.js";

export const ASK_TOOL_NAME = "ask_user_question";

const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = 4;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 4;

/** `choose`: the select (or, for a multi-select, its one input). `own`: the follow-up input of "Type something.". */
export type Step = "choose" | "own";

export interface QuestionOption {
  readonly label: string;
  readonly description: string;
  readonly preview?: string;
  /** The daemon cut the preview text (it ends early); the dialogs are unaffected. */
  readonly previewCut: boolean;
}

export interface Question {
  readonly question: string;
  /** Empty when the question has no header. */
  readonly header: string;
  readonly options: readonly QuestionOption[];
  readonly multiSelect: boolean;
}

/** Which dialog of a questionnaire a request is. */
export interface DialogPosition {
  readonly questionIndex: number;
  readonly step: Step;
}

/** The part of a dialog entry (pending or resolved) the mirror reads. */
export interface DialogLike {
  readonly method: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

/** Position of a dialog in the walk: strictly increasing along a questionnaire (`choose` before `own`). */
export function dialogOrder(position: DialogPosition): number {
  return position.questionIndex * 2 + (position.step === "own" ? 1 : 0);
}

/** What rpiv raises for one question and step. */
export interface ExpectedDialog {
  readonly method: "select" | "input";
  /** The title starts with this (input) or equals it / continues with a blank line (select, previews follow). */
  readonly titlePrefix: string;
  /** `select` only: the offered option lines; exactly one more line (the localised sentinel) follows. */
  readonly optionLines?: readonly string[];
}

/** One answered question of a finished call. */
export type Answer =
  | {
      readonly kind: "option";
      readonly label: string;
      readonly preview?: string;
      /** The preview was cut by the daemon's trimming. */
      readonly previewCut?: boolean;
    }
  | {
      readonly kind: "custom";
      readonly text: string;
      /** The text was cut by the daemon's trimming (show it ending with "…"). */
      readonly cut?: boolean;
    }
  | {
      readonly kind: "multi";
      readonly labels: readonly string[];
      /** Own text; empty when none. */
      readonly text: string;
      readonly cut?: boolean;
    };

/** A finished call's outcome. `answers` has one entry per question; `null` = left unanswered. */
export type QuestionnaireOutcome =
  | { readonly declined: true }
  | { readonly declined: false; readonly answers: readonly (Answer | null)[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** rpiv normalises at tool entry (#192): `\r\n` → `\n`, a lone `\r` removed. */
export function normalize(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "");
}

const PREVIEW_CUT_PATH = /^\/questions\/(\d+)\/options\/(\d+)\/preview$/;

interface MutableOption {
  label: string;
  description: string;
  preview?: string;
  previewCut: boolean;
}

function parseOption(value: unknown): MutableOption | null {
  if (!isRecord(value)) return null;
  const { label, description, preview } = value;
  if (typeof label !== "string" || typeof description !== "string") return null;
  if (preview !== undefined && typeof preview !== "string") return null;
  return {
    label: normalize(label),
    description: normalize(description),
    ...(preview !== undefined ? { preview: normalize(preview) } : {}),
    previewCut: false,
  };
}

function parseQuestion(value: unknown): { question: Question; options: MutableOption[] } | null {
  if (!isRecord(value)) return null;
  const { question, header, options, multiSelect } = value;
  if (typeof question !== "string" || typeof header !== "string") return null;
  if (multiSelect !== undefined && typeof multiSelect !== "boolean") return null;
  if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS)
    return null;
  const parsed: MutableOption[] = [];
  for (const item of options) {
    const option = parseOption(item);
    if (option === null) return null;
    parsed.push(option);
  }
  return {
    question: {
      question: normalize(question),
      header: normalize(header),
      options: parsed,
      multiSelect: multiSelect === true,
    },
    options: parsed,
  };
}

/**
 * The questions of an `ask_user_question` call, or `null` when the call is not exactly what rpiv's
 * walker takes (so it is not mirrored). Only preview strings may have been cut by the daemon's
 * trimming; a cut anywhere else (whole options or questions removed, a long label) means `null`.
 */
export function parseQuestionnaire(tool: ToolCallDetail): readonly Question[] | null {
  if (tool.kind !== "tool" || tool.name !== ASK_TOOL_NAME) return null;
  const args = tool.arguments;
  if (!isRecord(args) || !Array.isArray(args.questions)) return null;
  const raw = args.questions;
  if (raw.length < MIN_QUESTIONS || raw.length > MAX_QUESTIONS) return null;
  const questions: Question[] = [];
  const options: MutableOption[][] = [];
  for (const item of raw) {
    const parsed = parseQuestion(item);
    if (parsed === null) return null;
    questions.push(parsed.question);
    options.push(parsed.options);
  }
  for (const cut of tool.argumentsCut ?? []) {
    const match = PREVIEW_CUT_PATH.exec(cut.path);
    if (match === null) return null;
    const option = options[Number(match[1])]?.[Number(match[2])];
    if (option?.preview === undefined) return null;
    option.previewCut = true;
  }
  return questions;
}

/** `1. label — description`: the line rpiv offers for option `index`. */
export function optionLine(option: { label: string; description: string }, index: number): string {
  return `${index + 1}. ${option.label} — ${option.description}`;
}

function prefix(q: Question): string {
  return `${q.header !== "" ? `[${q.header}] ` : ""}${q.question}`;
}

function listBlock(q: Question): string {
  return `${prefix(q)}\n\n${q.options.map(optionLine).join("\n")}`;
}

/** The dialog rpiv raises for `q` at `step`; `null` when the step does not exist for the question (`own` of a multi-select). */
export function expectedDialog(q: Question, step: Step): ExpectedDialog | null {
  if (q.multiSelect) {
    return step === "choose" ? { method: "input", titlePrefix: `${listBlock(q)}\n\n` } : null;
  }
  if (step === "own") return { method: "input", titlePrefix: `${listBlock(q)}\n\n` };
  return { method: "select", titlePrefix: prefix(q), optionLines: q.options.map(optionLine) };
}

function titleMatches(expected: ExpectedDialog, title: string): boolean {
  if (expected.method === "input") return title.startsWith(expected.titlePrefix);
  // A select title is the prefix alone, or the prefix then a blank line and the preview blocks.
  return title === expected.titlePrefix || title.startsWith(`${expected.titlePrefix}\n\n`);
}

function stringOptions(payload: Readonly<Record<string, unknown>>): readonly string[] | null {
  const options = payload.options;
  if (!Array.isArray(options) || !options.every((o) => typeof o === "string")) return null;
  return options as string[];
}

function dialogMatches(expected: ExpectedDialog, dialog: DialogLike): boolean {
  if (dialog.method !== expected.method) return false;
  const title = dialog.payload.title;
  if (typeof title !== "string" || !titleMatches(expected, title)) return false;
  if (expected.optionLines === undefined) return true;
  const options = stringOptions(dialog.payload);
  if (options === null || options.length !== expected.optionLines.length + 1) return false;
  return expected.optionLines.every((line, i) => options[i] === line);
}

/**
 * Which question and step `dialog` is, or `null` when it is none of them or more than one (ambiguous
 * matches fail closed). Only the method, title prefix and option lines are compared, so a cut preview
 * block or a localised sentinel and instructions do not matter.
 */
export function matchDialog(
  questions: readonly Question[],
  dialog: DialogLike,
): DialogPosition | null {
  let found: DialogPosition | null = null;
  for (const [questionIndex, q] of questions.entries()) {
    for (const step of ["choose", "own"] as const) {
      const expected = expectedDialog(q, step);
      if (expected === null || !dialogMatches(expected, dialog)) continue;
      if (found !== null) return null;
      found = { questionIndex, step };
    }
  }
  return found;
}

/**
 * The reply rpiv parses for a multi-select: `<numbers>; <text>`. With nothing checked and a text the
 * numbers part is empty (`"; 2"`), so a text like "2" is never read as option 2; with nothing at
 * all it is `""`, which rpiv takes as a deliberate empty selection.
 */
export function encodeMulti(checked: readonly number[], own: string): string {
  const numbers = [...new Set(checked)]
    .toSorted((a, b) => a - b)
    .map((i) => i + 1)
    .join(",");
  return isBlank(own) ? numbers : `${numbers}; ${own}`;
}

/**
 * What to answer `dialog` (the `step` of question `q`) with for a drafted answer, or `null` when the
 * draft or the dialog does not fit. An option is answered with the offered line verbatim. Own text on
 * a single-select always goes through the sentinel line and then the follow-up input: a select reply
 * that equals an option label or is a bare number is read by rpiv as that option.
 */
export function responseFor(
  draft: QuestionDraft,
  q: Question,
  dialog: DialogLike,
  step: Step,
): AgentUiResponse | null {
  if (draft.multi !== q.multiSelect) return null;
  if (draft.multi) {
    if (step !== "choose" || dialog.method !== "input") return null;
    if (!draft.checked.every((i) => Number.isInteger(i) && i >= 0 && i < q.options.length))
      return null;
    return { value: encodeMulti(draft.checked, draft.own) };
  }
  if (step === "own") {
    if (dialog.method !== "input" || draft.option !== null || isBlank(draft.own)) return null;
    return { value: draft.own };
  }
  if (dialog.method !== "select") return null;
  const lines = stringOptions(dialog.payload);
  if (lines === null || lines.length !== q.options.length + 1) return null;
  if (draft.option !== null) {
    const line = Number.isInteger(draft.option) ? lines[draft.option] : undefined;
    return draft.option < q.options.length && line !== undefined ? { value: line } : null;
  }
  return isBlank(draft.own) ? null : { value: lines[lines.length - 1]! };
}

/** `/answers/N/<field>` cuts that leave the answer readable; anything else is a reason to fall back. */
const TOLERATED_ANSWER_CUT = /^\/answers\/(\d+)\/(question|answer|preview|notes)$/;

interface CutFlags {
  readonly answer: ReadonlySet<number>;
  readonly preview: ReadonlySet<number>;
  readonly question: ReadonlySet<number>;
}

function readCuts(cuts: readonly ArgumentsCut[]): CutFlags | null {
  const flags = {
    answer: new Set<number>(),
    preview: new Set<number>(),
    question: new Set<number>(),
  };
  for (const cut of cuts) {
    const match = TOLERATED_ANSWER_CUT.exec(cut.path);
    if (match === null) return null;
    const index = Number(match[1]);
    if (match[2] === "answer") flags.answer.add(index);
    else if (match[2] === "preview") flags.preview.add(index);
    else if (match[2] === "question") flags.question.add(index);
  }
  return flags;
}

function parseAnswer(
  value: unknown,
  q: Question,
  cuts: CutFlags,
): { index: number; answer: Answer } | null {
  if (!isRecord(value)) return null;
  const { questionIndex, question, kind, answer, selected, preview } = value;
  if (typeof questionIndex !== "number" || !Number.isInteger(questionIndex)) return null;
  if (typeof question !== "string") return null;
  if (!cuts.question.has(questionIndex) && normalize(question) !== q.question) return null;
  const cut = cuts.answer.has(questionIndex);
  if (kind === "option") {
    if (q.multiSelect || typeof answer !== "string") return null;
    if (preview !== undefined && typeof preview !== "string") return null;
    return {
      index: questionIndex,
      answer: {
        kind: "option",
        label: answer,
        ...(typeof preview === "string" && preview !== "" ? { preview } : {}),
        ...(cuts.preview.has(questionIndex) ? { previewCut: true } : {}),
      },
    };
  }
  if (kind === "custom") {
    if (q.multiSelect || typeof answer !== "string") return null;
    return {
      index: questionIndex,
      answer: { kind: "custom", text: answer, ...(cut ? { cut } : {}) },
    };
  }
  if (kind === "multi") {
    if (!q.multiSelect || !Array.isArray(selected) || !selected.every((s) => typeof s === "string"))
      return null;
    if (answer !== null && typeof answer !== "string") return null;
    return {
      index: questionIndex,
      answer: {
        kind: "multi",
        labels: selected as string[],
        text: answer ?? "",
        ...(cut ? { cut } : {}),
      },
    };
  }
  return null;
}

/**
 * A finished call's outcome from its result `details` (Q1; the tool's text output is never parsed), or
 * `null` when they are not rpiv's `QuestionnaireResult` for these questions (the call then gets the
 * generic tool card). `detailsCut` that removes answers or labels gives `null`; a cut answer text or
 * preview is flagged on the answer.
 */
export function answersFromDetails(
  details: unknown,
  questions: readonly Question[],
  detailsCut?: readonly ArgumentsCut[],
): QuestionnaireOutcome | null {
  if (
    !isRecord(details) ||
    !Array.isArray(details.answers) ||
    typeof details.cancelled !== "boolean"
  ) {
    return null;
  }
  if (details.cancelled) return { declined: true };
  const cuts = readCuts(detailsCut ?? []);
  if (cuts === null) return null;
  const answers: (Answer | null)[] = questions.map(() => null);
  for (const item of details.answers) {
    const questionIndex =
      isRecord(item) && typeof item.questionIndex === "number" ? item.questionIndex : -1;
    const q = questions[questionIndex];
    if (q === undefined) return null;
    const parsed = parseAnswer(item, q, cuts);
    if (parsed === null || answers[parsed.index] !== null) return null;
    answers[parsed.index] = parsed.answer;
  }
  return { declined: false, answers };
}
