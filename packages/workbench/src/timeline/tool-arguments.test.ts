import { describe, expect, it } from "vitest";
import {
  argumentPreview,
  argumentsJson,
  argumentsLayout,
  ARG_COMPACT_MAX_CHARS,
  formatOmittedBytes,
  type ArgField,
} from "./tool-arguments.js";

function fields(args: unknown, cuts?: Parameters<typeof argumentsLayout>[1]): readonly ArgField[] {
  return argumentsLayout(args, cuts)?.fields ?? [];
}

describe("argumentsLayout value rules", () => {
  it("shows one-line text, multi-line text, numbers, booleans and null", () => {
    const f = fields({ a: "x", b: "l1\nl2", c: 3, d: false, e: null });
    expect(f.map((x) => [x.name, x.value.kind])).toEqual([
      ["a", "text"],
      ["b", "block"],
      ["c", "scalar"],
      ["d", "scalar"],
      ["e", "null"],
    ]);
    expect(f[1]?.value).toMatchObject({ lines: ["l1", "l2"] });
  });

  it("lists primitive arrays whole (the renderer cuts) and shows empty containers", () => {
    const f = fields({ tags: ["a", 2, true], none: [], obj: {} });
    expect(f[0]?.value).toMatchObject({ kind: "list", items: ["a", "2", "true"] });
    expect(f[1]?.value).toMatchObject({ kind: "empty", text: "[]" });
    expect(f[2]?.value).toMatchObject({ kind: "empty", text: "{}" });
  });

  it("nests objects and arrays of objects two levels, then compact JSON cut with an ellipsis", () => {
    const deep = { k: "v".repeat(200) };
    const f = fields({ one: { two: { three: deep } }, rows: [{ id: 1 }] });
    const one = f[0]?.value;
    expect(one?.kind).toBe("group");
    const two = one?.kind === "group" ? one.fields[0]?.value : undefined;
    expect(two?.kind).toBe("group");
    const three = two?.kind === "group" ? two.fields[0]?.value : undefined;
    expect(three?.kind).toBe("compact");
    if (three?.kind === "compact") {
      expect(three.text).toHaveLength(ARG_COMPACT_MAX_CHARS);
      expect(three.text.endsWith("…")).toBe(true);
      expect(three.full).toBe(JSON.stringify(deep));
    }
    const rows = f[1]?.value;
    expect(rows?.kind === "group" && rows.fields[0]?.name).toBe("[0]");
  });

  it("shows a bare value as one unnamed field and nothing for absent/empty arguments", () => {
    expect(fields("just text")).toMatchObject([{ name: null, value: { kind: "text" } }]);
    expect(fields(["a", "b"])).toMatchObject([{ name: null, value: { kind: "list" } }]);
    expect(argumentsLayout(undefined, undefined)).toBeNull();
    expect(argumentsLayout({}, undefined)).toBeNull();
  });
});

describe("argumentsLayout cut notes", () => {
  it("attaches notes to the value at the JSON Pointer, with key escaping", () => {
    const f = fields({ text: "abc", "a/b": ["x"], deep: { list: [1] } }, [
      { path: "/text", omittedBytes: 196608 },
      { path: "/a~1b", omittedItems: 1 },
      { path: "/deep/list", omittedItems: 5 },
      { path: "/deep", omittedFields: 2 },
    ]);
    expect(f[0]?.value.notes).toEqual(["shortened, 192 KB not shown"]);
    expect(f[1]?.value.notes).toEqual(["1 more item not received"]);
    expect(f[2]?.value.notes).toEqual(["2 more fields not received"]);
    const deep = f[2]?.value;
    expect(deep?.kind === "group" && deep.fields[0]?.value.notes).toEqual([
      "5 more items not received",
    ]);
  });

  it("puts a root cut on the layout and an array item cut on the item", () => {
    const layout = argumentsLayout({ a: 1 }, [{ path: "", omittedFields: 3 }]);
    expect(layout?.notes).toEqual(["3 more fields not received"]);
    const f = fields({ rows: [{ id: 1 }, { id: 2 }] }, [{ path: "/rows/1", omittedFields: 1 }]);
    const rows = f[0]?.value;
    expect(rows?.kind === "group" && rows.fields[1]?.value.notes).toEqual([
      "1 more field not received",
    ]);
  });

  it("formats omitted bytes", () => {
    expect(formatOmittedBytes(500)).toBe("500 B");
    expect(formatOmittedBytes(2048)).toBe("2 KB");
    expect(formatOmittedBytes(3 * 1024 * 1024)).toBe("3.0 MB");
  });
});

describe("argumentPreview", () => {
  it("joins the primitive top-level fields, skipping objects, arrays and empty text", () => {
    expect(
      argumentPreview({
        city: "Paris",
        days: 3,
        opts: { a: 1 },
        list: [1],
        q: "",
        ok: true,
        n: null,
      }),
    ).toBe("city: Paris · days: 3 · ok: true · n: null");
  });

  it("turns line breaks into spaces and is empty without a primitive field", () => {
    expect(argumentPreview({ code: "a\n  b\r\nc" })).toBe("code: a b c");
    expect(argumentPreview({ opts: { a: 1 } })).toBe("");
    expect(argumentPreview("bare")).toBe("");
    expect(argumentPreview(undefined)).toBe("");
  });

  it("caps a very long value", () => {
    const preview = argumentPreview({ big: "x".repeat(5000) });
    expect(preview.length).toBeLessThanOrEqual(200);
    expect(preview.endsWith("…")).toBe(true);
  });
});

describe("argumentsJson", () => {
  it("pretty-prints the arguments as received", () => {
    expect(argumentsJson({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
});
