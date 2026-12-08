import { describe, expect, it } from "vitest";
import type { ToolCallDetail } from "@av-pi-studio/protocol";
import {
  HEADERLESS_ARGUMENTS,
  HEADERLESS_DIALOG,
  MOOD_DIALOG,
  MOOD_OWN_DIALOG,
  MULTI_DIALOG,
  OWNER_ARGUMENTS,
  PREVIEW_DIALOG,
} from "./ask-fixtures.js";
import type { MultiDraft, QuestionDraft, SingleDraft } from "./draft.js";
import type { Question } from "./rpiv-walker.js";
import {
  answersFromDetails,
  encodeMulti,
  expectedDialog,
  matchDialog,
  optionLine,
  parseQuestionnaire,
  responseFor,
} from "./rpiv-walker.js";

type ToolDetail = Extract<ToolCallDetail, { kind: "tool" }>;

function call(args: unknown, extra: Partial<ToolDetail> = {}): ToolDetail {
  return { kind: "tool", name: "ask_user_question", arguments: args, ...extra };
}

function owner(): readonly Question[] {
  return parseQuestionnaire(call(OWNER_ARGUMENTS))!;
}

function single(option: number | null, own = ""): SingleDraft {
  return { multi: false, option, own };
}

function multi(checked: readonly number[], own = ""): MultiDraft {
  return { multi: true, checked, own };
}

/** rpiv 2.16.0 `askMultiSelect`'s reading of the reply, copied for the round trip tests. */
function rpivReadsMulti(
  value: string,
  optionCount: number,
): { selected: number[]; custom: string | null } {
  const trimmed = value.trim();
  if (trimmed.length === 0) return { selected: [], custom: null };
  const [selectionPart = "", ...customParts] = trimmed.split(";");
  const selection = selectionPart.trim();
  const custom = customParts.join(";").trim();
  const tokens = selection.split(/[,\s]+/).filter((tok) => tok.length > 0);
  const indices = tokens.map((tok) => {
    const i = /^\d+\.?$/.test(tok) ? Number.parseInt(tok, 10) - 1 : -1;
    return i >= 0 && i < optionCount ? i : null;
  });
  if (selection.length === 0 || indices.every((i): i is number => i != null)) {
    const selected: number[] = [];
    for (const i of indices) if (i != null && !selected.includes(i)) selected.push(i);
    return { selected, custom: custom.length > 0 ? custom : null };
  }
  return { selected: [], custom: trimmed };
}

describe("parseQuestionnaire", () => {
  it("reads the owner's three questions", () => {
    const questions = owner();
    expect(questions.map((q) => [q.header, q.multiSelect, q.options.length])).toEqual([
      ["Multi 4 opts", true, 4],
      ["Preview code", false, 4],
      ["Custom text", false, 4],
    ]);
    expect(questions[1]!.options[1]).toMatchObject({ label: "Go", previewCut: false });
  });

  it("accepts a question without a header", () => {
    const questions = parseQuestionnaire(call(HEADERLESS_ARGUMENTS))!;
    expect(questions[0]!.header).toBe("");
  });

  it("normalises CRLF to LF and drops a lone CR in every text", () => {
    const questions = parseQuestionnaire(
      call({
        questions: [
          {
            question: "Which\r\nline?\r",
            header: "He\rad",
            options: [
              { label: "A\r", description: "d\r\ne", preview: "p1\r\np2\rp3" },
              { label: "B", description: "x" },
            ],
          },
        ],
      }),
    )!;
    expect(questions[0]).toMatchObject({ question: "Which\nline?", header: "Head" });
    expect(questions[0]!.options[0]).toMatchObject({
      label: "A",
      description: "d\ne",
      preview: "p1\np2p3",
    });
  });

  it("accepts a cut preview and flags it", () => {
    const questions = parseQuestionnaire(
      call(OWNER_ARGUMENTS, {
        argumentsCut: [{ path: "/questions/1/options/0/preview", omittedBytes: 9000 }],
      }),
    )!;
    expect(questions[1]!.options[0]!.previewCut).toBe(true);
    expect(questions[1]!.options[1]!.previewCut).toBe(false);
  });

  it("rejects a cut anywhere else, or on a preview that is not there", () => {
    for (const path of [
      "/questions/2/options/3",
      "/questions/2/options/3/label",
      "/questions/2/options",
      "/questions/2/question",
      "/questions",
      "/questions/0/options/0/preview", // the multi-select's first option has no preview
      "/questions/7/options/0/preview",
    ]) {
      expect(
        parseQuestionnaire(call(OWNER_ARGUMENTS, { argumentsCut: [{ path, omittedItems: 1 }] })),
        path,
      ).toBeNull();
    }
  });

  it("rejects anything that is not the walker's input", () => {
    const base = OWNER_ARGUMENTS.questions[2]!;
    const bad: unknown[] = [
      undefined,
      "x",
      {},
      { questions: [] },
      { questions: [base, base, base, base, base] },
      { questions: [{ ...base, options: [base.options[0]] }] },
      { questions: [{ ...base, options: [...base.options, base.options[0]] }] },
      { questions: [{ ...base, multiSelect: "yes" }] },
      { questions: [{ ...base, header: undefined }] },
      { questions: [{ ...base, question: 3 }] },
      { questions: [{ ...base, options: [{ label: "a", description: 1 }, base.options[1]] }] },
      {
        questions: [
          { ...base, options: [{ label: "a", description: "b", preview: 4 }, base.options[1]] },
        ],
      },
      { questions: ["a"] },
    ];
    for (const args of bad) expect(parseQuestionnaire(call(args))).toBeNull();
  });

  it("only recognises the ask_user_question tool kind", () => {
    expect(parseQuestionnaire(call(OWNER_ARGUMENTS, { name: "other" }))).toBeNull();
    expect(parseQuestionnaire({ kind: "shell", command: "ls" })).toBeNull();
  });
});

describe("expectedDialog and matchDialog", () => {
  it("builds the option lines rpiv offers", () => {
    expect(optionLine({ label: "Go", description: "Go snippet" }, 1)).toBe("2. Go — Go snippet");
    expect(expectedDialog(owner()[1]!, "choose")).toEqual({
      method: "select",
      titlePrefix: "[Preview code] Which code style do you prefer?",
      optionLines: (PREVIEW_DIALOG.payload.options as string[]).slice(0, 4),
    });
  });

  it("matches each of the owner's literal dialogs to its question and step", () => {
    const questions = owner();
    expect(matchDialog(questions, MULTI_DIALOG)).toEqual({ questionIndex: 0, step: "choose" });
    expect(matchDialog(questions, PREVIEW_DIALOG)).toEqual({ questionIndex: 1, step: "choose" });
    expect(matchDialog(questions, MOOD_DIALOG)).toEqual({ questionIndex: 2, step: "choose" });
    expect(matchDialog(questions, MOOD_OWN_DIALOG)).toEqual({ questionIndex: 2, step: "own" });
  });

  it("matches a header-less question: select and follow-up input", () => {
    const questions = parseQuestionnaire(call(HEADERLESS_ARGUMENTS))!;
    expect(matchDialog(questions, HEADERLESS_DIALOG)).toEqual({ questionIndex: 0, step: "choose" });
    expect(
      matchDialog(questions, {
        method: "input",
        payload: {
          title: "Pick a color?\n\n1. Red — Warm\n2. Blue — Cool\n\nType your answer:",
          placeholder: "",
        },
      }),
    ).toEqual({ questionIndex: 0, step: "own" });
  });

  it("ignores a localised sentinel and localised instructions", () => {
    const questions = owner();
    const german = {
      ...PREVIEW_DIALOG.payload,
      options: [
        ...(PREVIEW_DIALOG.payload.options as string[]).slice(0, 4),
        "5. Etwas anderes eingeben.",
      ],
    };
    expect(matchDialog(questions, { method: "select", payload: german })).toEqual({
      questionIndex: 1,
      step: "choose",
    });
    const title = (MULTI_DIALOG.payload.title as string).split("\n\n").slice(0, 2).join("\n\n");
    expect(
      matchDialog(questions, {
        method: "input",
        payload: { title: `${title}\n\nGib die Nummern ein, z. B. "1,3".` },
      }),
    ).toEqual({ questionIndex: 0, step: "choose" });
  });

  it("accepts a select whose previews were cut, or that has none", () => {
    const questions = owner();
    const title = PREVIEW_DIALOG.payload.title as string;
    const options = PREVIEW_DIALOG.payload.options;
    const cut = title.slice(0, title.indexOf("--- 2."));
    expect(
      matchDialog(questions, { method: "select", payload: { title: cut.trimEnd(), options } }),
    ).toEqual({
      questionIndex: 1,
      step: "choose",
    });
    expect(
      matchDialog(questions, {
        method: "select",
        payload: { title: "[Preview code] Which code style do you prefer?", options },
      }),
    ).toEqual({ questionIndex: 1, step: "choose" });
  });

  it("rejects a dialog that differs from the mirror", () => {
    const questions = owner();
    const opts = PREVIEW_DIALOG.payload.options as string[];
    const rejected: { method: string; payload: Record<string, unknown> }[] = [
      { method: "confirm", payload: PREVIEW_DIALOG.payload },
      { method: "editor", payload: PREVIEW_DIALOG.payload },
      { method: "select", payload: { ...PREVIEW_DIALOG.payload, title: undefined } },
      {
        method: "select",
        payload: { ...PREVIEW_DIALOG.payload, title: "Which code style do you prefer?" },
      },
      {
        method: "select",
        payload: {
          ...PREVIEW_DIALOG.payload,
          title: "[Preview code] Which code style do you prefer? Really?",
        },
      },
      { method: "select", payload: { ...PREVIEW_DIALOG.payload, options: opts.slice(0, 4) } },
      { method: "select", payload: { ...PREVIEW_DIALOG.payload, options: [...opts, "6. Extra"] } },
      {
        method: "select",
        payload: { ...PREVIEW_DIALOG.payload, options: [opts[1], opts[0], ...opts.slice(2)] },
      },
      {
        method: "select",
        payload: { ...PREVIEW_DIALOG.payload, options: ["1. Rust — changed", ...opts.slice(1)] },
      },
      { method: "select", payload: { ...PREVIEW_DIALOG.payload, options: undefined } },
      {
        method: "select",
        payload: { ...PREVIEW_DIALOG.payload, options: [...opts.slice(0, 4), 5] },
      },
      // the multi-select's title on a select, and a select's follow-up on the wrong method
      { method: "select", payload: MULTI_DIALOG.payload },
      {
        method: "input",
        payload: { title: "[Multi 4 opts] Which of these tools should we test next?" },
      },
    ];
    for (const dialog of rejected) expect(matchDialog(questions, dialog)).toBeNull();
  });

  it("never matches a multi-select's own step", () => {
    expect(expectedDialog(owner()[0]!, "own")).toBeNull();
  });
});

describe("encodeMulti", () => {
  it("numbers the checked options, ascending and unique", () => {
    expect(encodeMulti([], "")).toBe("");
    expect(encodeMulti([2, 0, 2], "")).toBe("1,3");
    expect(encodeMulti([1], "   ")).toBe("2");
  });

  it("puts the own text after the first semicolon, so a lone number stays text", () => {
    expect(encodeMulti([0, 3], "my own")).toBe("1,4; my own");
    expect(encodeMulti([], "2")).toBe("; 2");
    expect(encodeMulti([], "a;b")).toBe("; a;b");
  });

  it("is read back by rpiv as the same selection and text", () => {
    for (const [checked, own] of [
      [[], ""],
      [[0, 1], ""],
      [[], "2"],
      [[], "1,2"],
      [[2], "3"],
      [[0], "a;b; c"],
      [[], ";x"],
    ] as const) {
      const read = rpivReadsMulti(encodeMulti(checked, own), 4);
      expect(read.selected).toEqual([...checked]);
      expect(read.custom).toBe(own.trim() === "" ? null : own.trim());
    }
  });
});

describe("responseFor", () => {
  const questions = owner();
  const preview = PREVIEW_DIALOG;
  const mood = MOOD_DIALOG;

  it("answers an option with the offered line verbatim", () => {
    expect(responseFor(single(1), questions[1]!, preview, "choose")).toEqual({
      value: "2. Go — Go snippet",
    });
    expect(responseFor(single(0), questions[2]!, mood, "choose")).toEqual({
      value: "1. Happy — Feeling good",
    });
  });

  it("answers an own text with the sentinel line, then the text on the follow-up input", () => {
    const own = single(null, "bored");
    expect(responseFor(own, questions[2]!, mood, "choose")).toEqual({
      value: "5. Type something.",
    });
    expect(responseFor(own, questions[2]!, MOOD_OWN_DIALOG, "own")).toEqual({ value: "bored" });
  });

  it("sends the sentinel as the dialog offers it when localised", () => {
    const localised = {
      method: "select",
      payload: {
        title: "x",
        options: [...(mood.payload.options as string[]).slice(0, 4), "5. Etwas anderes."],
      },
    };
    expect(responseFor(single(null, "x"), questions[2]!, localised, "choose")).toEqual({
      value: "5. Etwas anderes.",
    });
  });

  it("keeps an own text that looks like an option, a number or has a semicolon", () => {
    for (const text of ["3", "2.", "Happy", "a; b", "  padded  "]) {
      expect(responseFor(single(null, text), questions[2]!, MOOD_OWN_DIALOG, "own")).toEqual({
        value: text,
      });
    }
  });

  it("prefers a chosen option over own text", () => {
    expect(responseFor(single(2, "ignored"), questions[2]!, mood, "choose")).toEqual({
      value: "3. Tired — Need rest",
    });
    expect(responseFor(single(2, "ignored"), questions[2]!, MOOD_OWN_DIALOG, "own")).toBeNull();
  });

  it("answers a multi-select with none, some, or text only", () => {
    const q = questions[0]!;
    expect(responseFor(multi([]), q, MULTI_DIALOG, "choose")).toEqual({ value: "" });
    expect(responseFor(multi([1, 0]), q, MULTI_DIALOG, "choose")).toEqual({ value: "1,2" });
    expect(responseFor(multi([], "my own"), q, MULTI_DIALOG, "choose")).toEqual({
      value: "; my own",
    });
    expect(responseFor(multi([3], "and more"), q, MULTI_DIALOG, "choose")).toEqual({
      value: "4; and more",
    });
  });

  it("returns null for an incomplete draft or a dialog that does not fit", () => {
    const cases: [
      QuestionDraft,
      number,
      { method: string; payload: Record<string, unknown> },
      "choose" | "own",
    ][] = [
      [single(null), 1, preview, "choose"],
      [single(null, "  "), 1, preview, "choose"],
      [single(9), 1, preview, "choose"],
      [single(4), 1, preview, "choose"],
      [single(0), 1, { method: "input", payload: {} }, "choose"],
      [single(0), 1, { method: "select", payload: { options: ["a"] } }, "choose"],
      [single(null, "x"), 1, preview, "own"],
      [multi([0]), 1, preview, "choose"],
      [single(0), 0, MULTI_DIALOG, "choose"],
      [multi([7]), 0, MULTI_DIALOG, "choose"],
      [multi([0]), 0, MULTI_DIALOG, "own"],
      [multi([0]), 0, preview, "choose"],
    ];
    for (const [draft, qi, dialog, step] of cases) {
      expect(responseFor(draft, questions[qi]!, dialog, step)).toBeNull();
    }
  });
});

describe("answersFromDetails", () => {
  const questions = owner();
  const q = OWNER_ARGUMENTS.questions;
  const details = {
    answers: [
      {
        questionIndex: 0,
        question: q[0]!.question,
        kind: "multi",
        answer: null,
        selected: ["bash", "grep"],
      },
      {
        questionIndex: 1,
        question: q[1]!.question,
        kind: "option",
        answer: "Go",
        preview: 'func main() {\n    fmt.Println("hello")\n}',
      },
      {
        questionIndex: 2,
        question: q[2]!.question,
        kind: "custom",
        answer: "sfdsfsfsdfsdfsdfs sfdf",
      },
    ],
    cancelled: false,
  };

  it("reads an option, an own text and a multi-select answer", () => {
    expect(answersFromDetails(details, questions)).toEqual({
      declined: false,
      answers: [
        { kind: "multi", labels: ["bash", "grep"], text: "" },
        { kind: "option", label: "Go", preview: 'func main() {\n    fmt.Println("hello")\n}' },
        { kind: "custom", text: "sfdsfsfsdfsdfsdfs sfdf" },
      ],
    });
  });

  it("reads a multi-select with own text and with nothing selected", () => {
    const withText = {
      ...details,
      answers: [{ ...details.answers[0]!, answer: "mine", selected: [] }],
    };
    expect(answersFromDetails(withText, questions)).toEqual({
      declined: false,
      answers: [{ kind: "multi", labels: [], text: "mine" }, null, null],
    });
  });

  it("reads a decline, with or without partial answers", () => {
    expect(answersFromDetails({ answers: [], cancelled: true }, questions)).toEqual({
      declined: true,
    });
    expect(
      answersFromDetails({ answers: details.answers.slice(0, 1), cancelled: true }, questions),
    ).toEqual({
      declined: true,
    });
  });

  it("leaves a question without an answer empty", () => {
    const partial = { ...details, answers: details.answers.slice(1) };
    const out = answersFromDetails(partial, questions);
    expect(out).toMatchObject({ declined: false });
    expect(out && !out.declined && out.answers[0]).toBeNull();
  });

  it("returns null for details that are not rpiv's result for these questions", () => {
    const first = details.answers[0]!;
    const bad: unknown[] = [
      undefined,
      null,
      "text",
      {},
      { answers: details.answers },
      { cancelled: false },
      { answers: "x", cancelled: false },
      { answers: details.answers, cancelled: "no" },
      { cancelled: false, answers: [{ ...first, kind: "weird" }] },
      { cancelled: false, answers: [{ ...first, questionIndex: 3 }] },
      { cancelled: false, answers: [{ ...first, questionIndex: 0.5 }] },
      { cancelled: false, answers: [first, first] },
      { cancelled: false, answers: [{ ...first, question: "another question" }] },
      { cancelled: false, answers: [{ ...first, kind: "option", answer: "bash" }] },
      { cancelled: false, answers: [{ ...first, selected: ["a", 2] }] },
      { cancelled: false, answers: [{ ...first, selected: undefined }] },
      { cancelled: false, answers: [{ ...first, answer: 4 }] },
      { cancelled: false, answers: [{ ...details.answers[1]!, answer: null }] },
      { cancelled: false, answers: [{ ...details.answers[2]!, kind: "multi", selected: [] }] },
      { cancelled: false, answers: ["x"] },
    ];
    for (const d of bad) expect(answersFromDetails(d, questions)).toBeNull();
  });

  it("falls back when the cut removed answers, flags cut text, and ignores a cut preview", () => {
    expect(
      answersFromDetails(details, questions, [{ path: "/answers", omittedItems: 2 }]),
    ).toBeNull();
    expect(
      answersFromDetails(details, questions, [{ path: "/answers/0/selected", omittedItems: 1 }]),
    ).toBeNull();
    expect(
      answersFromDetails(details, questions, [{ path: "/globalNote", omittedBytes: 10 }]),
    ).toBeNull();
    const out = answersFromDetails(details, questions, [
      { path: "/answers/2/answer", omittedBytes: 100 },
      { path: "/answers/1/preview", omittedBytes: 100 },
    ]);
    expect(out).toMatchObject({
      declined: false,
      answers: [
        { kind: "multi" },
        { kind: "option", label: "Go", previewCut: true },
        { kind: "custom", text: "sfdsfsfsdfsdfsdfs sfdf", cut: true },
      ],
    });
  });
});
