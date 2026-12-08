import { describe, expect, it } from "vitest";

import {
  MAX_IMAGE_BYTES,
  STRING_CAP,
  TOTAL_CAP,
  pickImages,
  trimArguments,
} from "./tool-arguments.js";

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

const repeatedRow = (tag: string): string[] => Array.from({ length: 60 }, () => tag.repeat(1000));

describe("trimArguments", () => {
  it("returns a value under both caps as it is, with no cuts", () => {
    const value = { city: "Paris", days: 3, tags: ["a", "b"], nested: { ok: true, none: null } };
    const result = trimArguments(value);
    expect(result.value).toBe(value);
    expect(result).not.toHaveProperty("cuts");
  });

  it("returns scalars and bare strings unchanged", () => {
    expect(trimArguments("text")).toEqual({ value: "text" });
    expect(trimArguments(7)).toEqual({ value: 7 });
    expect(trimArguments(null)).toEqual({ value: null });
  });

  it("cuts a string over 8 KiB to 8 KiB and reports the bytes left out at its path", () => {
    const result = trimArguments({ path: "a.txt", content: "x".repeat(100 * 1024) });
    const value = result.value as { path: string; content: string };
    expect(value.path).toBe("a.txt");
    expect(Buffer.byteLength(value.content)).toBe(STRING_CAP);
    expect(result.cuts).toEqual([{ path: "/content", omittedBytes: 100 * 1024 - STRING_CAP }]);
  });

  it("never splits a multi-byte character at the 8 KiB boundary", () => {
    // 'é' is two bytes: an odd cap lands inside one; '😀' is four bytes.
    for (const unit of ["é", "😀", "日"]) {
      const text = "a" + unit.repeat(STRING_CAP);
      const result = trimArguments({ text });
      const kept = (result.value as { text: string }).text;
      expect(Buffer.byteLength(kept)).toBeLessThanOrEqual(STRING_CAP);
      expect(kept).not.toContain("\uFFFD");
      expect(kept.startsWith("a")).toBe(true);
      expect(text.startsWith(kept)).toBe(true);
      const cut = result.cuts?.[0];
      expect(cut?.omittedBytes).toBe(Buffer.byteLength(text) - Buffer.byteLength(kept));
    }
  });

  it("cuts strings nested in arrays and objects, each reported once at its own path", () => {
    const long = "y".repeat(STRING_CAP + 10);
    const result = trimArguments({ a: [long, "short"], b: { c: long } });
    expect(result.cuts).toEqual([
      { path: "/a/0", omittedBytes: 10 },
      { path: "/b/c", omittedBytes: 10 },
    ]);
  });

  it("escapes / and ~ in keys of the JSON Pointer", () => {
    const long = "y".repeat(STRING_CAP + 1);
    const result = trimArguments({ "a/b": { "c~d": long } });
    expect(result.cuts).toEqual([{ path: "/a~1b/c~0d", omittedBytes: 1 }]);
  });

  it("drops items from the end of the longest array until the value fits", () => {
    const items = Array.from({ length: 200 }, (_, i) => `item-${i}-${"z".repeat(1000)}`);
    const result = trimArguments({ items, small: [1, 2, 3] });
    const value = result.value as { items: string[]; small: number[] };
    expect(bytes(value)).toBeLessThanOrEqual(TOTAL_CAP);
    expect(value.small).toEqual([1, 2, 3]);
    expect(value.items.length).toBeGreaterThan(0);
    expect(value.items).toEqual(items.slice(0, value.items.length));
    expect(result.cuts).toEqual([
      { path: "/items", omittedItems: items.length - value.items.length },
    ]);
  });

  it("picks the first array in document order when two are equally long", () => {
    const result = trimArguments({ first: repeatedRow("a"), second: repeatedRow("b") });
    const value = result.value as { first: string[]; second: string[] };
    expect(value.second).toHaveLength(60);
    expect(value.first.length).toBeLessThan(60);
    expect(result.cuts?.map((c) => c.path)).toEqual(["/first"]);
  });

  it("moves on to the next longest array once one is emptied", () => {
    const huge = Array.from({ length: 4 }, () => "h".repeat(8000));
    const big = Array.from({ length: 6 }, () => "b".repeat(8000));
    // 24 KiB of `huge` is not enough to fit 80 KiB under the cap, so `big` loses items as well.
    const result = trimArguments({ big, huge, third: huge.slice(), fourth: big.slice() });
    expect(bytes(result.value)).toBeLessThanOrEqual(TOTAL_CAP);
    expect(result.cuts?.length).toBeGreaterThan(0);
    for (const cut of result.cuts ?? []) expect(cut.omittedItems).toBeGreaterThan(0);
  });

  it("forgets a string cut that sat in an item dropped later", () => {
    const long = "q".repeat(STRING_CAP * 2);
    const rest = Array.from({ length: 12 }, (_, i) => `${i}${"w".repeat(7000)}`);
    const result = trimArguments({ rows: [...rest, long] });
    const value = result.value as { rows: string[] };
    expect(value.rows).not.toContain(long.slice(0, STRING_CAP));
    expect(result.cuts?.some((c) => c.path.startsWith("/rows/12"))).toBe(false);
    expect(result.cuts?.find((c) => c.path === "/rows")?.omittedItems).toBeGreaterThan(0);
  });

  it("drops object fields in document order as the last resort", () => {
    const fields: Record<string, string> = {};
    for (let i = 0; i < 2000; i++) fields[`field${i}`] = "v".repeat(100);
    const result = trimArguments(fields);
    const value = result.value as Record<string, string>;
    const kept = Object.keys(value);
    expect(bytes(value)).toBeLessThanOrEqual(TOTAL_CAP);
    expect(kept).toEqual(Object.keys(fields).slice(0, kept.length));
    expect(result.cuts).toEqual([{ path: "", omittedFields: 2000 - kept.length }]);
  });

  it("keeps the result a valid JSON value that survives a round trip", () => {
    const result = trimArguments({
      text: "t".repeat(STRING_CAP * 3),
      list: Array.from({ length: 5000 }, (_, i) => ({ i, pad: "p".repeat(50) })),
    });
    expect(JSON.parse(JSON.stringify(result.value))).toEqual(result.value);
    expect(bytes(result.value)).toBeLessThanOrEqual(TOTAL_CAP);
  });
});

const image = (data: string, mimeType = "image/png") => ({ type: "image", data, mimeType });

describe("pickImages", () => {
  it("returns nothing for content with no image blocks", () => {
    expect(pickImages([{ type: "text", text: "x" }])).toEqual({});
    expect(pickImages(undefined)).toEqual({});
    expect(pickImages("text")).toEqual({});
  });

  it("returns the image blocks in order as {mimeType, data}", () => {
    expect(
      pickImages([image("one"), { type: "text", text: "x" }, image("two", "image/jpeg")]),
    ).toEqual({
      images: [
        { mimeType: "image/png", data: "one" },
        { mimeType: "image/jpeg", data: "two" },
      ],
    });
  });

  it("keeps four of six images and counts the two left out", () => {
    const content = Array.from({ length: 6 }, (_, i) => image(`img${i}`));
    const result = pickImages(content);
    expect(result.images?.map((i) => i.data)).toEqual(["img0", "img1", "img2", "img3"]);
    expect(result.omitted).toBe(2);
  });

  it("leaves out an image over 1 MiB and counts it, without using up a slot", () => {
    const big = image("x".repeat(2 * 1024 * 1024));
    expect(big.data.length).toBeGreaterThan(MAX_IMAGE_BYTES);
    const result = pickImages([big, image("small")]);
    expect(result.images).toEqual([{ mimeType: "image/png", data: "small" }]);
    expect(result.omitted).toBe(1);
  });

  it("skips a block with no data or mimeType and does not count it", () => {
    const result = pickImages([
      { type: "image", mimeType: "image/png" },
      { type: "image", data: "x" },
      { type: "image", data: "", mimeType: "image/png" },
      image("ok"),
    ]);
    expect(result).toEqual({ images: [{ mimeType: "image/png", data: "ok" }] });
  });
});
