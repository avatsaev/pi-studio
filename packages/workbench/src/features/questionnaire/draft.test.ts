import { describe, expect, it } from "vitest";
import { OWNER_ARGUMENTS } from "./ask-fixtures.js";
import type { MultiDraft, SingleDraft } from "./draft.js";
import {
  chooseOption,
  chooseOwn,
  draftAnswer,
  emptyDraft,
  isComplete,
  isDraftComplete,
  toggleChecked,
  typeOwn,
} from "./draft.js";
import { parseQuestionnaire } from "./rpiv-walker.js";

const questions = parseQuestionnaire({
  kind: "tool",
  name: "ask_user_question",
  arguments: OWNER_ARGUMENTS,
})!;
const [multiQ, previewQ, moodQ] = questions as [
  (typeof questions)[0],
  (typeof questions)[0],
  (typeof questions)[0],
];

describe("draft updates", () => {
  it("starts empty with the shape of each question", () => {
    expect(emptyDraft(questions)).toEqual([
      { multi: true, checked: [], own: "" },
      { multi: false, option: null, own: "" },
      { multi: false, option: null, own: "" },
    ]);
  });

  it("keeps the checked options ascending and toggles them", () => {
    let d: MultiDraft = { multi: true, checked: [], own: "" };
    d = toggleChecked(d, 2);
    d = toggleChecked(d, 0);
    d = toggleChecked(d, 3);
    expect(d.checked).toEqual([0, 2, 3]);
    expect(toggleChecked(d, 2).checked).toEqual([0, 3]);
  });

  it("selects the own text by typing and the option by choosing", () => {
    let d: SingleDraft = { multi: false, option: 1, own: "" };
    d = typeOwn(d, "bored") as SingleDraft;
    expect(d).toEqual({ multi: false, option: null, own: "bored" });
    d = chooseOption(d, 2);
    expect(d).toEqual({ multi: false, option: 2, own: "bored" });
    expect(chooseOwn(d)).toEqual({ multi: false, option: null, own: "bored" });
  });

  it("keeps the chosen option while the own field is only blank", () => {
    expect(typeOwn({ multi: false, option: 1, own: "" }, "  ")).toEqual({
      multi: false,
      option: 1,
      own: "  ",
    });
  });

  it("adds the own text of a multi-select without touching the checks", () => {
    expect(typeOwn({ multi: true, checked: [1], own: "" }, "x")).toEqual({
      multi: true,
      checked: [1],
      own: "x",
    });
  });
});

describe("isComplete", () => {
  it("is always true for a multi-select, even with nothing checked", () => {
    expect(isComplete(multiQ, { multi: true, checked: [], own: "" })).toBe(true);
  });

  it("needs an option or a non-blank own text for a single-select", () => {
    expect(isComplete(previewQ, { multi: false, option: null, own: "" })).toBe(false);
    expect(isComplete(previewQ, { multi: false, option: null, own: "   " })).toBe(false);
    expect(isComplete(previewQ, { multi: false, option: 0, own: "" })).toBe(true);
    expect(isComplete(previewQ, { multi: false, option: null, own: "mine" })).toBe(true);
  });

  it("is never complete for an option that does not exist or a draft of the wrong shape", () => {
    expect(isComplete(previewQ, { multi: false, option: 4, own: "text" })).toBe(false);
    expect(isComplete(multiQ, { multi: true, checked: [4], own: "" })).toBe(false);
    expect(isComplete(previewQ, { multi: true, checked: [], own: "" })).toBe(false);
    expect(isComplete(multiQ, { multi: false, option: 0, own: "" })).toBe(false);
  });

  it("enables Submit only when every question is complete", () => {
    const d = emptyDraft(questions);
    expect(isDraftComplete(questions, d)).toBe(false);
    const full = [d[0]!, { multi: false, option: 1, own: "" }, typeOwn(d[2]!, "bored")] as const;
    expect(isDraftComplete(questions, full)).toBe(true);
    expect(isDraftComplete(questions, full.slice(0, 2))).toBe(false);
  });
});

describe("draftAnswer", () => {
  it("describes a draft like a finished call's answer", () => {
    expect(draftAnswer(multiQ, { multi: true, checked: [0, 1], own: " and more " })).toEqual({
      kind: "multi",
      labels: ["bash", "grep"],
      text: "and more",
    });
    expect(draftAnswer(multiQ, { multi: true, checked: [], own: "" })).toEqual({
      kind: "multi",
      labels: [],
      text: "",
    });
    expect(draftAnswer(previewQ, { multi: false, option: 1, own: "" })).toEqual({
      kind: "option",
      label: "Go",
      preview: 'func main() {\n    fmt.Println("hello")\n}',
    });
    expect(draftAnswer(moodQ, { multi: false, option: null, own: " bored " })).toEqual({
      kind: "custom",
      text: "bored",
    });
  });

  it("is null for an incomplete draft", () => {
    expect(draftAnswer(moodQ, { multi: false, option: null, own: "" })).toBeNull();
  });
});
