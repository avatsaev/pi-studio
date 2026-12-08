import { describe, expect, it } from "vitest";
import {
  ellipsize,
  oneLine,
  statusChipModel,
  widgetLineCut,
  WIDGET_LINE_LIMIT,
} from "./surface-model.js";

const entry = (i: number, text: string) => ({ surfaceKey: `k${i}`, text });

describe("oneLine", () => {
  it("turns line breaks into single spaces", () => {
    expect(oneLine("a\nb\r\n  c")).toBe("a b c");
    expect(oneLine("  x  ")).toBe("x");
  });
});

describe("ellipsize", () => {
  it("keeps short text and cuts long text to the limit including the ellipsis", () => {
    expect(ellipsize("abc", 3)).toBe("abc");
    expect(ellipsize("abcd", 3)).toBe("ab…");
  });
});

describe("statusChipModel", () => {
  it("cuts a chip at 24 characters and keeps the full one-line text as title", () => {
    const text = "x".repeat(30) + "\nsecond";
    const { chips } = statusChipModel([entry(1, text)]);
    expect(chips[0]?.text).toHaveLength(24);
    expect(chips[0]?.title).toBe(`${"x".repeat(30)} second`);
  });

  it("shows four chips and a +N chip listing the rest", () => {
    const m = statusChipModel([1, 2, 3, 4, 5, 6].map((i) => entry(i, `s${i}`)));
    expect(m.chips.map((c) => c.text)).toEqual(["s1", "s2", "s3", "s4"]);
    expect(m.overflow).toEqual({ text: "+2", title: "s5\ns6" });
  });

  it("has no overflow at four entries and skips empty texts", () => {
    const m = statusChipModel([entry(1, "a"), entry(2, "  "), entry(3, "c")]);
    expect(m.chips.map((c) => c.key)).toEqual(["k1", "k3"]);
    expect(m.overflow).toBeNull();
  });
});

describe("widgetLineCut", () => {
  const lines = Array.from({ length: 500 }, (_, i) => `l${i}`);
  it("shows 10 lines and reports the rest", () => {
    const cut = widgetLineCut(lines, false);
    expect(cut.shown).toHaveLength(WIDGET_LINE_LIMIT);
    expect(cut.hidden).toBe(490);
  });
  it("shows everything when expanded or short", () => {
    expect(widgetLineCut(lines, true).hidden).toBe(0);
    expect(widgetLineCut(lines.slice(0, 10), false).shown).toHaveLength(10);
  });
});
