import { describe, expect, it } from "vitest";
import { answerSummary, answerText, chosenPreview } from "./answer-view.js";
import type { Question } from "./rpiv-walker.js";

describe("answer text", () => {
  it("splits chosen labels from typed text", () => {
    expect(answerText({ kind: "option", label: "Go" })).toEqual({ labels: "Go", typed: "" });
    expect(answerText({ kind: "custom", text: "calm-ish" })).toEqual({
      labels: "",
      typed: "calm-ish",
    });
    expect(answerText({ kind: "multi", labels: ["bash", "grep"], text: "more" })).toEqual({
      labels: "bash, grep",
      typed: "more",
    });
  });

  it("summarises on one line, joining labels and typed text with a comma", () => {
    expect(answerSummary({ kind: "multi", labels: ["bash", "grep"], text: "" })).toBe("bash, grep");
    expect(answerSummary({ kind: "multi", labels: ["bash"], text: "x" })).toBe("bash, x");
    expect(answerSummary({ kind: "multi", labels: [], text: "" })).toBe("");
    expect(answerSummary({ kind: "custom", text: "mine" })).toBe("mine");
  });
});

describe("chosenPreview", () => {
  const question: Question = {
    question: "Style?",
    header: "",
    multiSelect: false,
    options: [
      { label: "Rust", description: "", preview: "fn main() {}", previewCut: false },
      { label: "Go", description: "", preview: "func m", previewCut: true },
      { label: "Plain", description: "", previewCut: false },
    ],
  };

  it("takes the option's preview from the call's arguments", () => {
    expect(chosenPreview(question, { kind: "option", label: "Rust", preview: "other" })).toEqual({
      text: "fn main() {}",
      cut: false,
    });
  });

  it("falls back to the result's own preview when the option has none", () => {
    expect(
      chosenPreview(question, { kind: "option", label: "Plain", preview: "from result" }),
    ).toEqual({
      text: "from result",
      cut: false,
    });
    expect(chosenPreview(question, { kind: "option", label: "Plain" })).toBeNull();
  });

  it("prefers the whole preview when the arguments' copy was cut", () => {
    const whole = { kind: "option" as const, label: "Go", preview: "func main() {}" };
    expect(chosenPreview(question, whole)).toEqual({ text: "func main() {}", cut: false });
    expect(chosenPreview(question, { ...whole, previewCut: true })).toEqual({
      text: "func m",
      cut: true,
    });
  });

  it("has no preview for own text or a multi-select answer", () => {
    expect(chosenPreview(question, { kind: "custom", text: "x" })).toBeNull();
    expect(chosenPreview(question, { kind: "multi", labels: ["Rust"], text: "" })).toBeNull();
  });
});
