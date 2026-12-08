import type { AgentStreamEvent, ToolCallDetail } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";

import {
  ASK_DECLINE_MESSAGE,
  ASK_SCRIPT_RECIPES,
  askEndEvent,
  askScriptCalls,
  askStartEvent,
  buildAskEnvelope,
  getAskScriptHelpText,
  parseAskScript,
  replayAskWalk,
  type AskParams,
  type AskResult,
  type AskScriptRecipe,
} from "./ask-script.js";

type CallRecipe = Exclude<AskScriptRecipe, "help">;

const CALL_RECIPES: CallRecipe[] = ["default", "one", "cut", "big", "two"];

const PREVIEW_CUT_PATH = /^\/questions\/\d+\/options\/\d+\/preview$/;

/** The `tool` of a `tool_call` event of the generic tool kind. */
function toolOf(event: AgentStreamEvent): Extract<ToolCallDetail, { kind: "tool" }> {
  if (event.kind !== "tool_call" || event.tool.kind !== "tool") throw new Error("not a tool row");
  return event.tool;
}

describe("parseAskScript", () => {
  it("returns null for an ordinary prompt or a later mention", () => {
    expect(parseAskScript("hello")).toBeNull();
    expect(parseAskScript("explain #ask please")).toBeNull();
    expect(parseAskScript("#asking")).toBeNull();
  });

  it("treats a bare #ask as the default recipe and an unknown recipe as help", () => {
    expect(parseAskScript("#ask")).toBe("default");
    expect(parseAskScript("  #ASK  ")).toBe("default");
    expect(parseAskScript("#ask banana")).toBe("help");
  });

  it("parses every documented recipe", () => {
    for (const recipe of ASK_SCRIPT_RECIPES) {
      expect(parseAskScript(`#ask ${recipe}`)).toBe(recipe);
    }
  });

  it("help text names every recipe", () => {
    for (const recipe of ["one", "cut", "big", "two", "help"]) {
      expect(getAskScriptHelpText()).toContain(`#ask ${recipe}`);
    }
    expect(getAskScriptHelpText()).toMatch(/^ {2}#ask {8}three questions/m);
  });
});

describe("askScriptCalls", () => {
  it("yields calls rpiv's validator would accept (1-4 questions, 2-4 options, no reserved or duplicate labels)", () => {
    for (const recipe of CALL_RECIPES) {
      for (const params of askScriptCalls(recipe)) {
        expect(params.questions.length).toBeGreaterThanOrEqual(1);
        expect(params.questions.length).toBeLessThanOrEqual(4);
        const texts = params.questions.map((q) => q.question);
        expect(new Set(texts).size).toBe(texts.length);
        for (const q of params.questions) {
          expect(q.options.length).toBeGreaterThanOrEqual(2);
          expect(q.options.length).toBeLessThanOrEqual(4);
          const labels = q.options.map((o) => o.label);
          expect(new Set(labels).size).toBe(labels.length);
          expect(labels).not.toContain("Other");
          expect(labels).not.toContain("Type something.");
          expect(labels).not.toContain("Next");
        }
      }
    }
  });

  it("default: the owner's three questions", () => {
    const [params] = askScriptCalls("default");
    expect(
      params!.questions.map((q) => [q.header, q.multiSelect === true, q.options.length]),
    ).toEqual([
      ["Multi 4 opts", true, 4],
      ["Preview code", false, 4],
      ["Custom text", false, 4],
    ]);
    expect(params!.questions[0]!.options.map((o) => o.label)).toEqual([
      "bash",
      "grep",
      "read",
      "edit",
    ]);
    expect(params!.questions[1]!.options.map((o) => o.label)).toEqual([
      "Rust",
      "Go",
      "Python",
      "TypeScript",
    ]);
    expect(params!.questions[1]!.options.every((o) => (o.preview ?? "").length > 0)).toBe(true);
  });

  it("one: a single single-select question with an empty header; two: two calls", () => {
    const [one] = askScriptCalls("one");
    expect(one!.questions).toHaveLength(1);
    expect(one!.questions[0]).toMatchObject({ header: "" });
    expect(one!.questions[0]!.multiSelect).toBeUndefined();
    expect(askScriptCalls("two")).toHaveLength(2);
  });
});

/** The first answer of the default recipe (multi-select) as the walk reports it. */
const multi = (answer: string | null, selected: string[]) => ({
  questionIndex: 0,
  question: "Which of these tools should we test next?",
  kind: "multi",
  answer,
  selected,
});

describe("the walk equals rpiv-ask-user-question 2.16.0's runRpcQuestionnaire", () => {
  const [params] = askScriptCalls("default") as [AskParams];
  const SENTINEL = "5. Type something.";
  const MOOD_LINES = [
    "1. Happy — Feeling good",
    "2. Calm — Taking it easy",
    "3. Tired — Need rest",
    "4. Curious — Want to explore",
  ];
  const MULTI_TITLE =
    "[Multi 4 opts] Which of these tools should we test next?\n\n" +
    "1. bash — Run shell commands\n2. grep — Search file contents\n3. read — Read files\n4. edit — Edit files\n\n" +
    'Enter the numbers of all that apply, comma-separated (e.g. "1,3"). Add "; custom answer" to include your own text, or type only custom text.';
  const PREVIEW_TITLE =
    "[Preview code] Which code style do you prefer?" +
    '\n\n--- 1. Rust preview ---\nfn main() {\n    println!("hello");\n}' +
    '\n\n--- 2. Go preview ---\nfunc main() {\n    fmt.Println("hello")\n}' +
    '\n\n--- 3. Python preview ---\nprint("hello")' +
    '\n\n--- 4. TypeScript preview ---\nconsole.log("hello");';
  const PREVIEW_LINES = [
    "1. Rust — Rust snippet",
    "2. Go — Go snippet",
    "3. Python — Python snippet",
    "4. TypeScript — TS snippet",
    SENTINEL,
  ];
  const MOOD_TITLE = "[Custom text] Which of these is closest to your mood?";
  const MOOD_OWN_TITLE = `${MOOD_TITLE}\n\n${MOOD_LINES.join("\n")}\n\nType your answer:`;

  it("raises, for #ask, an input, a select with previews in its title, and a select that opens a follow-up input", async () => {
    const { dialogs, result, envelope } = await replayAskWalk(params, [
      "1,2",
      PREVIEW_LINES[1],
      SENTINEL,
      "feeling fine",
    ]);

    expect(dialogs).toEqual([
      { method: "input", title: MULTI_TITLE, placeholder: "1,3; custom answer" },
      { method: "select", title: PREVIEW_TITLE, options: PREVIEW_LINES },
      { method: "select", title: MOOD_TITLE, options: [...MOOD_LINES, SENTINEL] },
      { method: "input", title: MOOD_OWN_TITLE, placeholder: "" },
    ]);
    expect(result).toEqual({
      answers: [
        {
          questionIndex: 0,
          question: "Which of these tools should we test next?",
          kind: "multi",
          answer: null,
          selected: ["bash", "grep"],
        },
        {
          questionIndex: 1,
          question: "Which code style do you prefer?",
          kind: "option",
          answer: "Go",
          preview: 'func main() {\n    fmt.Println("hello")\n}',
        },
        {
          questionIndex: 2,
          question: "Which of these is closest to your mood?",
          kind: "custom",
          answer: "feeling fine",
        },
      ],
      cancelled: false,
    });
    expect(envelope.details).toEqual(result);
    expect(envelope.text).toBe(
      'User has answered your questions: "Which of these tools should we test next?"="bash, grep". ' +
        '"Which code style do you prefer?"="Go". selected preview: func main() {\n    fmt.Println("hello")\n}. ' +
        '"Which of these is closest to your mood?"="feeling fine". ' +
        "You can now continue with the user's answers in mind.",
    );
  });

  it("a blank or cancelled follow-up returns to the options", async () => {
    const { dialogs, result } = await replayAskWalk({ questions: [params.questions[2]!] }, [
      SENTINEL,
      "   ",
      SENTINEL,
      undefined,
      MOOD_LINES[3],
    ]);
    expect(dialogs.map((d) => d.method)).toEqual(["select", "input", "select", "input", "select"]);
    expect(dialogs[2]).toEqual(dialogs[0]);
    expect(result.answers).toEqual([
      {
        questionIndex: 0,
        question: "Which of these is closest to your mood?",
        kind: "option",
        answer: "Curious",
      },
    ]);
  });

  it("reads a select reply as rpiv does: offered line, bare number, label, else own text", async () => {
    const question = { questions: [params.questions[2]!] };
    const answerOf = async (reply: string) =>
      (await replayAskWalk(question, [reply])).result.answers[0];

    expect(await answerOf(MOOD_LINES[0]!)).toMatchObject({ kind: "option", answer: "Happy" });
    expect(await answerOf("2")).toMatchObject({ kind: "option", answer: "Calm" });
    expect(await answerOf("3.")).toMatchObject({ kind: "option", answer: "Tired" });
    expect(await answerOf("Curious")).toMatchObject({ kind: "option", answer: "Curious" });
    expect(await answerOf("  anxious  ")).toMatchObject({ kind: "custom", answer: "anxious" });
    // A number past the last line is the user's text, not an option.
    expect(await answerOf("9")).toMatchObject({ kind: "custom", answer: "9" });
  });

  it("parses a multi-select reply as rpiv does", async () => {
    const question = { questions: [params.questions[0]!] };
    const answerOf = async (reply: string) =>
      (await replayAskWalk(question, [reply])).result.answers[0];

    expect(await answerOf("")).toEqual(multi(null, []));
    expect(await answerOf("  ")).toEqual(multi(null, []));
    expect(await answerOf("3,1")).toEqual(multi(null, ["read", "bash"]));
    expect(await answerOf("1 2 2")).toEqual(multi(null, ["bash", "grep"]));
    expect(await answerOf("2; plus mine")).toEqual(multi("plus mine", ["grep"]));
    expect(await answerOf("; only mine")).toEqual(multi("only mine", []));
    expect(await answerOf("1; a; b")).toEqual(multi("a; b", ["bash"]));
    // Unparseable or out of range: the whole reply is kept as text.
    expect(await answerOf("fish")).toEqual(multi("fish", []));
    expect(await answerOf("9")).toEqual(multi("9", []));
  });

  it("a dismissed dialog cancels the questionnaire with the answers so far and rpiv's decline text", async () => {
    const { dialogs, result, envelope } = await replayAskWalk(params, ["1", undefined]);
    expect(dialogs).toHaveLength(2);
    expect(result).toEqual({
      answers: [
        {
          questionIndex: 0,
          question: "Which of these tools should we test next?",
          kind: "multi",
          answer: null,
          selected: ["bash"],
        },
      ],
      cancelled: true,
    });
    expect(envelope).toEqual({
      text: ASK_DECLINE_MESSAGE,
      details: { answers: result.answers, cancelled: true },
    });
    expect(ASK_DECLINE_MESSAGE).toBe("User declined to answer questions");
  });

  it("a blank select reply declines too", async () => {
    const { result } = await replayAskWalk({ questions: [params.questions[2]!] }, ["  "]);
    expect(result).toEqual({ answers: [], cancelled: true });
  });

  it("an own answer on a multi-select keeps the number-like text via '; '", async () => {
    const { envelope } = await replayAskWalk({ questions: [params.questions[0]!] }, ["; 2"]);
    expect(envelope.text).toContain('="2".');
    expect(envelope.details.answers[0]).toMatchObject({ answer: "2", selected: [] });
  });

  it("an empty multi-select answer reads '(no input)' in the envelope", async () => {
    const { envelope } = await replayAskWalk({ questions: [params.questions[0]!] }, [""]);
    expect(envelope.text).toBe(
      'User has answered your questions: "Which of these tools should we test next?"="(no input)". ' +
        "You can now continue with the user's answers in mind.",
    );
  });

  it("#ask one raises a single select titled by the question alone (no header)", async () => {
    const [one] = askScriptCalls("one") as [AskParams];
    const { dialogs, result } = await replayAskWalk(one, [
      "2. Production — Deploy to the live cluster",
    ]);
    expect(dialogs).toEqual([
      {
        method: "select",
        title: "Which environment should we deploy to?",
        options: [
          "1. Staging — Deploy to the staging cluster",
          "2. Production — Deploy to the live cluster",
          "3. Type something.",
        ],
      },
    ]);
    expect(result.answers).toEqual([
      {
        questionIndex: 0,
        question: "Which environment should we deploy to?",
        kind: "option",
        answer: "Production",
      },
    ]);
  });

  it("folds at most 600 characters of a preview into the select title", async () => {
    const [cut] = askScriptCalls("cut") as [AskParams];
    const { dialogs } = await replayAskWalk(cut, [undefined]);
    const sidebar = cut.questions[0]!.options[0]!.preview!;
    expect(dialogs[0]!.title).toContain(`--- 1. Sidebar preview ---\n${sidebar.slice(0, 600)}\n\n`);
    expect(dialogs[0]!.title).not.toContain(sidebar.slice(0, 601));
    expect(dialogs[0]!.title).toContain("--- 3. Tabs preview ---\nTab strip across the top");
    expect(dialogs[0]!.title).not.toContain("4. Plain preview");
  });

  it("replayAskWalk throws on a leftover or a missing reply", async () => {
    await expect(replayAskWalk(params, ["1", "Go"])).rejects.toThrow(/no reply left/);
    await expect(replayAskWalk({ questions: [params.questions[0]!] }, ["1", "2"])).rejects.toThrow(
      /1 replies left unused/,
    );
  });
});

describe("askStartEvent / askEndEvent", () => {
  it("start row: running tool_call of the generic tool kind carrying the arguments", () => {
    const [params] = askScriptCalls("default") as [AskParams];
    const event = askStartEvent("c1", params);
    expect(event).toMatchObject({ kind: "tool_call", callId: "c1", status: "running" });
    const tool = toolOf(event);
    expect(tool.name).toBe("ask_user_question");
    expect(tool.arguments).toEqual(params);
    expect(tool).not.toHaveProperty("argumentsCut");
    expect(tool).not.toHaveProperty("details");
  });

  it("#ask, one and two arrive uncut", () => {
    for (const recipe of ["default", "one", "two"] as const) {
      for (const params of askScriptCalls(recipe)) {
        expect(toolOf(askStartEvent("c", params))).not.toHaveProperty("argumentsCut");
      }
    }
  });

  it("#ask cut: argumentsCut on preview paths only, every question and option kept", () => {
    const [params] = askScriptCalls("cut") as [AskParams];
    const tool = toolOf(askStartEvent("c", params));
    const cuts = tool.argumentsCut ?? [];
    expect(cuts.map((c) => c.path)).toEqual([
      "/questions/0/options/0/preview",
      "/questions/0/options/1/preview",
    ]);
    expect(cuts.every((c) => PREVIEW_CUT_PATH.test(c.path) && (c.omittedBytes ?? 0) > 0)).toBe(
      true,
    );
    const sent = tool.arguments as AskParams;
    expect(sent.questions).toHaveLength(1);
    expect(sent.questions[0]!.options).toHaveLength(4);
    expect(sent.questions[0]!.options[0]!.preview).toHaveLength(8 * 1024);
    // The walk still sees the full preview: only the wire copy is cut.
    expect(params.questions[0]!.options[0]!.preview).toHaveLength(10_000);
  });

  it("#ask big: arguments over 64 KiB, cut on non-preview paths (a whole question)", () => {
    const [params] = askScriptCalls("big") as [AskParams];
    expect(Buffer.byteLength(JSON.stringify(params))).toBeGreaterThan(64 * 1024);
    const tool = toolOf(askStartEvent("c", params));
    const cuts = tool.argumentsCut ?? [];
    expect(cuts).toEqual([{ path: "/questions", omittedItems: 1 }]);
    expect(cuts.some((c) => PREVIEW_CUT_PATH.test(c.path))).toBe(false);
    expect(Buffer.byteLength(JSON.stringify(tool.arguments))).toBeLessThanOrEqual(64 * 1024);
  });

  it("end row: rpiv's text as output, the result as details, no arguments", () => {
    const [params] = askScriptCalls("one") as [AskParams];
    const envelope = buildAskEnvelope(
      {
        answers: [
          {
            questionIndex: 0,
            question: "Which environment should we deploy to?",
            kind: "option",
            answer: "Staging",
          },
        ],
        cancelled: false,
      },
      params,
    );
    const event = askEndEvent("c1", envelope);
    expect(event).toMatchObject({ kind: "tool_call", callId: "c1", status: "completed" });
    const tool = toolOf(event);
    expect(tool.output).toBe(envelope.text);
    expect(tool.details).toEqual(envelope.details);
    expect(tool).not.toHaveProperty("arguments");
    expect(tool).not.toHaveProperty("detailsCut");
  });

  it("end row: a chosen preview over 8 KiB is cut in details, with detailsCut", async () => {
    const [params] = askScriptCalls("cut") as [AskParams];
    const sidebar = params.questions[0]!.options[0]!;
    const { envelope } = await replayAskWalk(params, ["1. Sidebar — Navigation on the left"]);
    // The text the model reads carries the whole preview; the wire details are trimmed.
    expect(envelope.text).toContain(sidebar.preview!);
    const tool = toolOf(askEndEvent("c", envelope));
    expect(tool.detailsCut).toEqual([
      { path: "/answers/0/preview", omittedBytes: 10_000 - 8 * 1024 },
    ]);
    const sent = tool.details as AskResult;
    expect(sent.answers[0]!.preview).toHaveLength(8 * 1024);
  });
});
