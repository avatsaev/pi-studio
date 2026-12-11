import { describe, expect, it } from "vitest";
import { PREVIEW_SOURCE_CHARS, previewOmitsText, reasoningPreview } from "./reasoning-preview.js";

describe("reasoningPreview", () => {
  it("folds line breaks into single spaces", () => {
    expect(reasoningPreview("First thought.\n\n  Second   thought.\r\nThird.")).toBe(
      "First thought. Second thought. Third.",
    );
  });

  it("drops heading, quote, list and fence markers but keeps their words", () => {
    const text = "## Plan\n> note\n- one\n* two\n3. three\n```ts\nconst a = 1;\n```\nend";
    expect(reasoningPreview(text)).toBe("Plan note one two three const a = 1; end");
  });

  it("keeps the text of links and images, and drops emphasis and code marks", () => {
    expect(
      reasoningPreview("**Bold** and `code` with [a link](https://x.test/a_b) and ![alt](p.png)"),
    ).toBe("Bold and code with a link and alt");
  });

  it("leaves underscores inside words alone", () => {
    expect(reasoningPreview("use snake_case_names, _emphasised_ words")).toBe(
      "use snake_case_names, emphasised words",
    );
  });

  it("reads only the start of a long thought", () => {
    const long = "word ".repeat(1000);
    expect(reasoningPreview(long).length).toBeLessThanOrEqual(PREVIEW_SOURCE_CHARS);
  });

  it("says when the preview was made from only a part of the thought", () => {
    // A wide pane can show all 600 characters within its three lines: the rest must stay openable.
    expect(previewOmitsText("x".repeat(PREVIEW_SOURCE_CHARS))).toBe(false);
    expect(previewOmitsText("x".repeat(PREVIEW_SOURCE_CHARS + 1))).toBe(true);
  });

  it("is empty for whitespace and markup only", () => {
    expect(reasoningPreview("  \n```\n```\n")).toBe("");
  });
});
