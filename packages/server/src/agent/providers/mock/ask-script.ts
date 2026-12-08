import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import { trimJson } from "../pi/tool-arguments.js";

/**
 * Scripted `ask_user_question` trigger for the mock provider (features/questionnaire-form.md
 * § Mock provider). Typing an `#ask ...` prompt makes the mock play the tool the way
 * rpiv-ask-user-question 2.16.0 plays it in RPC mode: a running `tool_call`, then one native dialog
 * per question (`runRpcQuestionnaire`), each awaited before the next, then the completed call with
 * rpiv's text envelope as `output` and the `QuestionnaireResult` as `details`. The browser can build
 * and check the questionnaire form with no model and no credential. Mirrors `#ui` / `#tool` /
 * `#ext`: a pure, cheap-prefix-checked parser, a `help` recipe, and recognised-but-unknown input
 * falling back to help rather than an ordinary echo.
 *
 * MIRRORS rpiv-ask-user-question 2.16.0, kept in this one file: `rpc-fallback.ts`
 * (`runRpcQuestionnaire`, `askSingleSelect`, `askMultiSelect`, `formatOptionLine`,
 * `buildPreviewBlock`), `tool/response-envelope.ts` (`buildQuestionnaireResponse`),
 * `tool/format-answer.ts` (`formatAnswerScalar`) and `tool/types.ts` (`QuestionAnswer`,
 * `QuestionnaireResult`). Strings are rpiv's English ones (its i18n pack is not mirrored). On an
 * rpiv bump re-read those files and update this one; the workbench's `rpiv-walker.ts` mirrors the
 * same walk from the other side. Left out because the RPC walker never reaches them: notes, the
 * global note and the `unanswered` segment of a partial submit.
 *
 * Grammar (also echoed verbatim by `#ask help`):
 *
 *   #ask        three questions: multi-select of 4, single-select with code previews, single-select for an own answer
 *   #ask one    one single-select question, no header
 *   #ask cut    previews over 8 KiB: the arguments arrive with `argumentsCut` on preview paths only
 *   #ask big    arguments over 64 KiB: whole questions are cut (recognition must fail closed)
 *   #ask two    two calls running at once (recognition must fail closed)
 *   #ask help   this list
 */

export const ASK_SCRIPT_RECIPES = ["default", "one", "cut", "big", "two", "help"] as const;

export type AskScriptRecipe = (typeof ASK_SCRIPT_RECIPES)[number];

const RECIPE_SET: ReadonlySet<string> = new Set(ASK_SCRIPT_RECIPES);

const HELP_TEXT = `#ask script recipes (an ask_user_question call answered through dialogs, as rpiv-ask-user-question does in RPC mode):
  #ask        three questions: multi-select of 4, single-select with code previews, single-select for an own answer
  #ask one    one single-select question, no header
  #ask cut    previews over 8 KiB: the arguments arrive shortened on preview paths only
  #ask big    arguments over 64 KiB: whole questions are cut (not recognisable as a form)
  #ask two    two calls running at once (not recognisable as a form)
  #ask help   this list`;

export function getAskScriptHelpText(): string {
  return HELP_TEXT;
}

/** Parses an `#ask ...` prompt into the recipe it names. Returns `null` when `prompt` is not a
 *  script. A bare `#ask` is the default recipe; an unrecognised recipe returns `"help"`. */
export function parseAskScript(prompt: string): AskScriptRecipe | null {
  const trimmed = prompt.trim();
  if (!/^#ask(\s|$)/i.test(trimmed)) return null;

  const rest = trimmed.slice("#ask".length).trim();
  if (rest === "") return "default";
  return RECIPE_SET.has(rest) ? (rest as AskScriptRecipe) : "help";
}

// ---------------------------------------------------------------------------------------------
// rpiv's shapes (tool/types.ts), reduced to what the RPC walker uses.
// ---------------------------------------------------------------------------------------------

export const ASK_TOOL_NAME = "ask_user_question";

export interface AskOption {
  label: string;
  description: string;
  preview?: string;
}

export interface AskQuestion {
  question: string;
  header: string;
  options: AskOption[];
  multiSelect?: boolean;
}

export interface AskParams {
  questions: AskQuestion[];
}

export interface AskAnswer {
  questionIndex: number;
  question: string;
  kind: "option" | "custom" | "multi";
  answer: string | null;
  selected?: string[];
  preview?: string;
}

export interface AskResult {
  answers: AskAnswer[];
  cancelled: boolean;
}

// ---------------------------------------------------------------------------------------------
// The walk (rpc-fallback.ts)
// ---------------------------------------------------------------------------------------------

/** rpiv's `DialogUI`: the two dialog primitives the walker uses. `undefined` is a dismissed dialog. */
export interface AskDialogUi {
  select: (title: string, options: string[]) => Promise<string | undefined>;
  input: (title: string, placeholder?: string) => Promise<string | undefined>;
}

/** The sentinel row's label, `ROW_INTENT_META.other.label` (rpiv's locale-aware `displayLabel("other")`). */
const SENTINEL_LABEL = "Type something.";
const MULTI_SELECT_INSTRUCTIONS =
  'Enter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.';
const CUSTOM_ANSWER_TITLE = "Type your answer:";
const MULTI_SELECT_PLACEHOLDER = "1,3; custom answer";
/** Longest preview slice folded into a select title before truncation. */
const MAX_PREVIEW_CHARS = 600;

function formatOptionLine(option: AskOption, index: number): string {
  return `${index + 1}. ${option.label} — ${option.description}`;
}

/** A leading-digits token to a 0-based option index; out of range and NaN give `null`. */
function parseIndex(token: string, count: number): number | null {
  const i = Number.parseInt(token, 10) - 1;
  return i >= 0 && i < count ? i : null;
}

/** Previews folded into the select title: RPC has no side-by-side pane. */
function buildPreviewBlock(question: AskQuestion): string {
  const blocks = question.options.flatMap((o, i) =>
    o.preview && o.preview.length > 0
      ? [`--- ${i + 1}. ${o.label} preview ---\n${o.preview.slice(0, MAX_PREVIEW_CHARS)}`]
      : [],
  );
  return blocks.length > 0 ? `\n\n${blocks.join("\n\n")}` : "";
}

/** `rpc-fallback.ts` `runRpcQuestionnaire`: one dialog per question; a dismissed dialog cancels the whole questionnaire. */
export async function runAskWalk(ui: AskDialogUi, params: AskParams): Promise<AskResult> {
  const answers: AskAnswer[] = [];
  for (let qi = 0; qi < params.questions.length; qi++) {
    const q = params.questions[qi]!;
    const header = q.header ? `[${q.header}] ` : "";
    const answer = q.multiSelect
      ? await askMultiSelect(ui, q, qi, header)
      : await askSingleSelect(ui, q, qi, header);
    if (answer === undefined) return { answers, cancelled: true };
    answers.push(answer);
  }
  return { answers, cancelled: false };
}

async function askSingleSelect(
  ui: AskDialogUi,
  q: AskQuestion,
  questionIndex: number,
  header: string,
): Promise<AskAnswer | undefined> {
  const options = q.options.map(formatOptionLine);
  options.push(`${q.options.length + 1}. ${SENTINEL_LABEL}`);
  const title = `${header}${q.question}${buildPreviewBlock(q)}`;
  for (;;) {
    const chosen = await ui.select(title, options);
    if (chosen == null) return undefined;
    const reply = chosen.trim();
    if (reply.length === 0) return undefined;
    const idx = resolveSingleSelectReply(chosen, reply, options, q);
    if (idx === undefined) {
      return { questionIndex, question: q.question, kind: "custom", answer: reply };
    }
    if (idx < q.options.length) {
      const o = q.options[idx]!;
      return {
        questionIndex,
        question: q.question,
        kind: "option",
        answer: o.label,
        ...(o.preview && o.preview.length > 0 ? { preview: o.preview } : {}),
      };
    }
    // The sentinel opens a free-text follow-up; cancelling it, or a blank reply, goes back to the options.
    const typed = await ui.input(
      `${header}${q.question}\n\n${q.options.map(formatOptionLine).join("\n")}\n\n${CUSTOM_ANSWER_TITLE}`,
      "",
    );
    if (typed == null || typed.trim().length === 0) continue;
    return { questionIndex, question: q.question, kind: "custom", answer: typed };
  }
}

/** Option index for a select reply, or `undefined` when the reply is the user's own text. */
function resolveSingleSelectReply(
  chosen: string,
  reply: string,
  lines: readonly string[],
  q: AskQuestion,
): number | undefined {
  const line = lines.indexOf(chosen);
  if (line >= 0) return line;
  if (/^\d+\.?$/.test(reply)) return parseIndex(reply, lines.length) ?? undefined;
  const label = q.options.findIndex((o) => o.label === reply);
  return label >= 0 ? label : undefined;
}

async function askMultiSelect(
  ui: AskDialogUi,
  q: AskQuestion,
  questionIndex: number,
  header: string,
): Promise<AskAnswer | undefined> {
  const list = q.options.map(formatOptionLine).join("\n");
  const value = await ui.input(
    `${header}${q.question}\n\n${list}\n\n${MULTI_SELECT_INSTRUCTIONS}`,
    MULTI_SELECT_PLACEHOLDER,
  );
  if (value == null) return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return { questionIndex, question: q.question, kind: "multi", answer: null, selected: [] };
  }
  const [selectionPart = "", ...customParts] = trimmed.split(";");
  const selection = selectionPart.trim();
  const custom = customParts.join(";").trim();
  const tokens = selection.split(/[,\s]+/).filter((tok) => tok.length > 0);
  const indices = tokens.map((tok) =>
    /^\d+\.?$/.test(tok) ? parseIndex(tok, q.options.length) : null,
  );
  if (selection.length === 0 || indices.every((i): i is number => i != null)) {
    const selected: string[] = [];
    for (const i of indices) {
      if (i == null) continue;
      const label = q.options[i]!.label;
      if (!selected.includes(label)) selected.push(label);
    }
    return {
      questionIndex,
      question: q.question,
      kind: "multi",
      answer: custom.length > 0 ? custom : null,
      selected,
    };
  }
  // Unparseable input is kept verbatim as custom text.
  return { questionIndex, question: q.question, kind: "multi", answer: trimmed, selected: [] };
}

// ---------------------------------------------------------------------------------------------
// The envelope (tool/response-envelope.ts, tool/format-answer.ts)
// ---------------------------------------------------------------------------------------------

export const ASK_DECLINE_MESSAGE = "User declined to answer questions";
const ENVELOPE_PREFIX = "User has answered your questions:";
const ENVELOPE_SUFFIX = "You can now continue with the user's answers in mind.";
const NO_INPUT_PLACEHOLDER = "(no input)";

function formatAnswerScalar(a: AskAnswer): string {
  switch (a.kind) {
    case "multi": {
      const values = [...(a.selected ?? [])];
      if (a.answer && a.answer.length > 0) values.push(a.answer);
      return values.length > 0 ? values.join(", ") : NO_INPUT_PLACEHOLDER;
    }
    case "custom":
      return a.answer && a.answer.length > 0 ? a.answer : NO_INPUT_PLACEHOLDER;
    case "option":
      return a.answer ?? NO_INPUT_PLACEHOLDER;
  }
}

function buildAnswerSegment(a: AskAnswer): string {
  const parts: string[] = [`"${a.question}"="${formatAnswerScalar(a)}"`];
  if (a.preview && a.preview.length > 0) parts.push(`selected preview: ${a.preview}`);
  return `${parts.join(". ")}.`;
}

/** What the tool returns: the text the model reads and the structured `details`. */
export interface AskEnvelope {
  text: string;
  details: AskResult;
}

/** `buildQuestionnaireResponse` for a result the RPC walker can produce (cancelled, or every question answered). */
export function buildAskEnvelope(result: AskResult, params: AskParams): AskEnvelope {
  if (result.cancelled) {
    return { text: ASK_DECLINE_MESSAGE, details: { answers: result.answers, cancelled: true } };
  }
  const segments: string[] = [];
  for (let i = 0; i < params.questions.length; i++) {
    const a = result.answers.find((x) => x.questionIndex === i);
    if (a) segments.push(buildAnswerSegment(a));
  }
  if (segments.length === 0) {
    return { text: ASK_DECLINE_MESSAGE, details: { answers: result.answers, cancelled: true } };
  }
  return {
    text: `${ENVELOPE_PREFIX} ${segments.join(" ")} ${ENVELOPE_SUFFIX}`,
    details: result,
  };
}

// ---------------------------------------------------------------------------------------------
// Pinning the walk
// ---------------------------------------------------------------------------------------------

/** One dialog the walk raised, as the `agent_ui` request carries it. */
export interface AskDialog {
  method: "select" | "input";
  title: string;
  /** `select` only: the offered lines, sentinel last. */
  options?: string[];
  /** `input` only. */
  placeholder?: string;
}

/** The request payload of a dialog: `{title, options}` for a select, `{title, placeholder}` for an input. */
export function askDialogPayload(dialog: AskDialog): Record<string, unknown> {
  return dialog.method === "select"
    ? { title: dialog.title, options: dialog.options }
    : { title: dialog.title, placeholder: dialog.placeholder };
}

/**
 * Runs the walk against scripted replies, one per dialog in the order the walk raises them (`undefined`
 * dismisses it), and returns the dialogs it raised with the result and the envelope. Throws when the
 * walk raises more dialogs than there are replies, or leaves replies unused, so a test pins the whole
 * sequence.
 */
export async function replayAskWalk(
  params: AskParams,
  replies: readonly (string | undefined)[],
): Promise<{ dialogs: AskDialog[]; result: AskResult; envelope: AskEnvelope }> {
  const dialogs: AskDialog[] = [];
  const next = (dialog: AskDialog): Promise<string | undefined> => {
    if (dialogs.length >= replies.length) {
      throw new Error(`the walk raised dialog ${dialogs.length + 1} with no reply left`);
    }
    const reply = replies[dialogs.length];
    dialogs.push(dialog);
    return Promise.resolve(reply);
  };
  const result = await runAskWalk(
    {
      select: (title, options) => next({ method: "select", title, options }),
      input: (title, placeholder) =>
        next({ method: "input", title, ...(placeholder !== undefined ? { placeholder } : {}) }),
    },
    params,
  );
  if (dialogs.length < replies.length) {
    throw new Error(`${replies.length - dialogs.length} replies left unused`);
  }
  return { dialogs, result, envelope: buildAskEnvelope(result, params) };
}

// ---------------------------------------------------------------------------------------------
// Question sets
// ---------------------------------------------------------------------------------------------

/** The owner's three questions. */
const DEFAULT_QUESTIONS: AskQuestion[] = [
  {
    question: "Which of these tools should we test next?",
    header: "Multi 4 opts",
    multiSelect: true,
    options: [
      { label: "bash", description: "Run shell commands" },
      { label: "grep", description: "Search file contents" },
      { label: "read", description: "Read files" },
      { label: "edit", description: "Edit files" },
    ],
  },
  {
    question: "Which code style do you prefer?",
    header: "Preview code",
    options: [
      {
        label: "Rust",
        description: "Rust snippet",
        preview: 'fn main() {\n    println!("hello");\n}',
      },
      {
        label: "Go",
        description: "Go snippet",
        preview: 'func main() {\n    fmt.Println("hello")\n}',
      },
      { label: "Python", description: "Python snippet", preview: 'print("hello")' },
      {
        label: "TypeScript",
        description: "TS snippet",
        preview: 'console.log("hello");',
      },
    ],
  },
  {
    question: "Which of these is closest to your mood?",
    header: "Custom text",
    options: [
      { label: "Happy", description: "Feeling good" },
      { label: "Calm", description: "Taking it easy" },
      { label: "Tired", description: "Need rest" },
      { label: "Curious", description: "Want to explore" },
    ],
  },
];

const ONE_QUESTION: AskQuestion = {
  question: "Which environment should we deploy to?",
  header: "",
  options: [
    { label: "Staging", description: "Deploy to the staging cluster" },
    { label: "Production", description: "Deploy to the live cluster" },
  ],
};

/** The second call of `#ask two`. */
const CHECKS_QUESTION: AskQuestion = {
  question: "Which checks should run before the release?",
  header: "Checks",
  multiSelect: true,
  options: [
    { label: "lint", description: "Static analysis" },
    { label: "test", description: "Unit tests" },
    { label: "build", description: "Production build" },
  ],
};

/** `bytes` of ASCII text made of numbered rows under `seed` (so the cut point is readable in the form). */
function filler(seed: string, bytes: number): string {
  let text = "";
  for (let row = 1; text.length < bytes; row++) text += `${seed} row ${row}\n`;
  return text.slice(0, bytes);
}

/** Previews over the 8 KiB string cap: the cut lands on preview paths only. */
const CUT_QUESTION: AskQuestion = {
  question: "Which layout should the page use?",
  header: "Layouts",
  options: [
    { label: "Sidebar", description: "Navigation on the left", preview: filler("sidebar", 10_000) },
    { label: "Topbar", description: "Navigation on top", preview: filler("topbar", 12_000) },
    { label: "Tabs", description: "A tab strip", preview: "Tab strip across the top" },
    { label: "Plain", description: "No navigation" },
  ],
};

/** Three questions of four 6000-character options: 72 KiB of arguments, so a whole question is cut. */
function bigQuestions(): AskQuestion[] {
  return ["A", "B", "C"].map((group) => ({
    question: `Which option of group ${group} do you want?`,
    header: `Group ${group}`,
    options: [1, 2, 3, 4].map((n) => ({
      label: `${group}${n}`,
      description: filler(`${group}${n}`, 6000),
    })),
  }));
}

/** The `ask_user_question` calls a recipe makes, in start order. */
export function askScriptCalls(recipe: Exclude<AskScriptRecipe, "help">): AskParams[] {
  switch (recipe) {
    case "default":
      return [{ questions: DEFAULT_QUESTIONS }];
    case "one":
      return [{ questions: [ONE_QUESTION] }];
    case "cut":
      return [{ questions: [CUT_QUESTION] }];
    case "big":
      return [{ questions: bigQuestions() }];
    case "two":
      return [{ questions: [ONE_QUESTION] }, { questions: [CHECKS_QUESTION] }];
  }
}

// ---------------------------------------------------------------------------------------------
// Stream events
// ---------------------------------------------------------------------------------------------

/** The start row of a call: the arguments as the daemon carries them (trimmed, `argumentsCut` when anything was cut). */
export function askStartEvent(callId: string, params: AskParams): AgentStreamEvent {
  const { value, cuts } = trimJson(params);
  return {
    kind: "tool_call",
    callId,
    status: "running",
    tool: {
      kind: "tool",
      name: ASK_TOOL_NAME,
      arguments: value,
      ...(cuts ? { argumentsCut: cuts } : {}),
    },
  };
}

/** The end row: like Pi's, no arguments; the envelope's text and `details` (trimmed, `detailsCut` when anything was cut). */
export function askEndEvent(callId: string, envelope: AskEnvelope): AgentStreamEvent {
  const { value, cuts } = trimJson(envelope.details);
  return {
    kind: "tool_call",
    callId,
    status: "completed",
    tool: {
      kind: "tool",
      name: ASK_TOOL_NAME,
      output: envelope.text,
      details: value,
      ...(cuts ? { detailsCut: cuts } : {}),
    },
  };
}
