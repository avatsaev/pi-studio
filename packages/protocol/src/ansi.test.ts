import { describe, expect, it } from "vitest";
import { stripAnsi } from "./ansi.js";

describe("stripAnsi", () => {
  it("removes 256-colour and 24-bit colour sequences", () => {
    expect(stripAnsi("\u001b[38;5;5mstyled\u001b[39m")).toBe("styled");
    expect(stripAnsi("\u001b[38;2;10;20;30mrgb\u001b[0m")).toBe("rgb");
  });
  it("removes bold and dim", () => {
    expect(stripAnsi("\u001b[1mbold\u001b[22m \u001b[2mdim\u001b[22m")).toBe("bold dim");
  });
  it("removes OSC 8 hyperlinks but keeps their text", () => {
    expect(stripAnsi("\u001b]8;;https://x.test\u001b\\link\u001b]8;;\u001b\\")).toBe("link");
    expect(stripAnsi("\u001b]8;;https://x.test\u0007link\u001b]8;;\u0007")).toBe("link");
  });
  it("leaves plain, multi-line and non-ASCII text untouched", () => {
    const text = "plain\nline two — π ✓ [not an escape]";
    expect(stripAnsi(text)).toBe(text);
  });
});
