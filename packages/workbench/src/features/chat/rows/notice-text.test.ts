import { describe, expect, it } from "vitest";
import { cutNotice, NOTICE_LINE_LIMIT, noticeLevel } from "./notice-text.js";

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

describe("noticeLevel", () => {
  it("keeps warning and error, and reads anything else as info", () => {
    expect(noticeLevel("warning")).toBe("warning");
    expect(noticeLevel("error")).toBe("error");
    expect(noticeLevel("info")).toBe("info");
    expect(noticeLevel("bogus")).toBe("info");
  });
});

describe("cutNotice", () => {
  it("leaves a short message whole, line breaks kept", () => {
    expect(cutNotice("a\nb\n\nc", false)).toEqual({ text: "a\nb\n\nc", cut: false });
  });

  it("does not count a trailing line break as a line", () => {
    const message = `${lines(NOTICE_LINE_LIMIT)}\n`;
    expect(cutNotice(message, false)).toEqual({ text: lines(NOTICE_LINE_LIMIT), cut: false });
  });

  it("cuts a longer message at the limit and shows all of it once expanded", () => {
    const message = lines(NOTICE_LINE_LIMIT + 5);
    expect(cutNotice(message, false)).toEqual({ text: lines(NOTICE_LINE_LIMIT), cut: true });
    expect(cutNotice(message, true)).toEqual({ text: message, cut: true });
  });
});
