import { describe, expect, it } from "vitest";

import { MARKUP_MAX_BYTES, markupView } from "./custom-markup";

function wrap(n: number): string {
  return `{"k":"${"a".repeat(n)}"}`;
}

function flatFields(text: string): Record<string, unknown> {
  const view = markupView(text);
  if (view.kind !== "fields") throw new Error(`expected fields, got ${view.kind}`);
  return view.fields;
}

describe("markupView: prose", () => {
  it.each([
    ["empty", ""],
    ["whitespace only", "  \n "],
    ["a sentence", "Build finished in 4s"],
    ["a tag inside prose", "Use <b> for bold"],
    ["an element followed by prose", "<note>done</note> and then some"],
    ["prose before an element", "Result: <note>done</note>"],
    ["two sibling elements", "<a>1</a><b>2</b>"],
    ["two elements of the root's name", "<b>x</b> and <b>y</b>"],
    ["invalid JSON object", "{not json}"],
    ["truncated JSON", '{"a": 1'],
    ["a markdown link", "[docs](https://example.com) for details"],
    ["a doctype", "<!DOCTYPE html><html></html>"],
    ["a processing instruction", '<?xml version="1.0"?><a><b>1</b></a>'],
    ["a self-closed element", "<note/>"],
    ["an unterminated element", "<note><a>1</a>"],
    ["mismatched end tags", "<a><b>1</a></b></a>"],
    ["a child end tag that does not match", "<r><a>1</b></r>"],
    ["a stray < in child text", "<r><a>1 < 2</a></r>"],
    ["a start tag with no name", "< a>x</ a>"],
  ])("%s", (_name, text) => {
    expect(markupView(text)).toEqual({ kind: "prose" });
  });

  it("is prose for markup over 64 KiB, and parses markup right at the cap", () => {
    const overhead = wrap(0).length;
    expect(markupView(wrap(MARKUP_MAX_BYTES - overhead)).kind).toBe("fields");
    expect(markupView(wrap(MARKUP_MAX_BYTES - overhead + 1))).toEqual({ kind: "prose" });
  });

  it("counts bytes, not characters, for the cap", () => {
    // 3-byte characters: 30 000 of them are under the character count but over the byte cap.
    const text = `{"k":"${"€".repeat(30_000)}"}`;
    expect(text.length).toBeLessThan(MARKUP_MAX_BYTES);
    expect(markupView(text)).toEqual({ kind: "prose" });
  });
});

describe("markupView: JSON", () => {
  it("is fields for an object with at least one key", () => {
    expect(markupView('{"job":"j1","n":{"deep":1}}')).toEqual({
      kind: "fields",
      source: "json",
      fields: { job: "j1", n: { deep: 1 } },
    });
  });

  it("ignores surrounding whitespace", () => {
    expect(markupView('\n  {"a": 1}  \n').kind).toBe("fields");
  });

  it("keeps a JSON key named __proto__ as an own field", () => {
    const fields = flatFields('{"__proto__": "x", "b": 1}');
    expect(Object.keys(fields)).toEqual(["__proto__", "b"]);
  });

  it.each([
    ["{}", "{}"],
    ["[]", "[]"],
    ["an array of numbers", "[1, 2, 3]"],
    ["an array of objects", '[{"a":1},{"a":2}]'],
  ])("is code for %s", (_name, text) => {
    expect(markupView(text)).toMatchObject({ kind: "code", language: "json" });
  });

  it("counts the lines of the trimmed text", () => {
    expect(markupView("{}")).toEqual({ kind: "code", language: "json", lineCount: 1 });
    expect(markupView("  [\n  1,\n  2\n]\n")).toEqual({
      kind: "code",
      language: "json",
      lineCount: 4,
    });
  });
});

describe("markupView: flat XML", () => {
  it("reads child elements in document order", () => {
    const view = markupView(
      "<probe-status><job_id>j1a2b3</job_id><state>completed</state><log_file>/tmp/probe/j1.log</log_file><summary>Probe run finished &amp; cleaned up</summary></probe-status>",
    );
    expect(view).toEqual({
      kind: "fields",
      source: "xml",
      root: "probe-status",
      fields: {
        job_id: "j1a2b3",
        state: "completed",
        log_file: "/tmp/probe/j1.log",
        summary: "Probe run finished & cleaned up",
      },
    });
  });

  it("lists fields in document order", () => {
    expect(Object.keys(flatFields("<r><b>1</b><a>2</a></r>"))).toEqual(["b", "a"]);
  });

  it("allows whitespace and newlines between children", () => {
    expect(flatFields("<task>\n  <id>abc123</id>\n  <state>done</state>\n</task>")).toEqual({
      id: "abc123",
      state: "done",
    });
  });

  it("decodes named and numeric entities once", () => {
    const fields = flatFields(
      "<r><a>&lt;b&gt; &quot;x&quot; &apos;y&apos;</a><b>&#65;&#x42;&#x1F600;</b><c>&amp;lt;</c></r>",
    );
    expect(fields).toEqual({ a: `<b> "x" 'y'`, b: "AB😀", c: "&lt;" });
  });

  it("leaves a reference it cannot decode as written", () => {
    expect(flatFields("<r><a>Tom &amp; Jerry &nbsp; &#0; &#xD800;</a></r>")).toEqual({
      a: "Tom & Jerry &nbsp; &#0; &#xD800;",
    });
  });

  it("turns a repeated name into an array of its texts", () => {
    expect(flatFields("<r><line>a</line><other>x</other><line>b</line><line>c</line></r>")).toEqual(
      {
        line: ["a", "b", "c"],
        other: "x",
      },
    );
  });

  it("reads <x/> as an empty string", () => {
    expect(flatFields("<r><x/><y /><z></z></r>")).toEqual({ x: "", y: "", z: "" });
  });

  it("builds a null-prototype object where __proto__ and constructor are ordinary fields", () => {
    const fields = flatFields("<r><__proto__>p</__proto__><constructor>c</constructor></r>");
    expect(Object.getPrototypeOf(fields)).toBeNull();
    expect(Object.keys(fields)).toEqual(["__proto__", "constructor"]);
    expect(Object.getOwnPropertyDescriptor(fields, "__proto__")?.value).toBe("p");
    expect(fields.constructor).toBe("c");
  });

  it("accepts names with dots, colons, dashes and underscores", () => {
    expect(flatFields("<ns:r><a.b>1</a.b><c-d>2</c-d><_e:f>3</_e:f></ns:r>")).toEqual({
      "a.b": "1",
      "c-d": "2",
      "_e:f": "3",
    });
  });

  it("keeps child text verbatim, including inner whitespace", () => {
    expect(flatFields("<r><a> two  words </a></r>")).toEqual({ a: " two  words " });
  });
});

describe("markupView: XML that is not flat", () => {
  it.each([
    ["an empty root", "<r></r>", "r"],
    ["a root with only whitespace", "<r>\n</r>", "r"],
    ["an attribute on the root", '<r id="1"><a>1</a></r>', "r"],
    ["an attribute on a child", '<r><a k="v">1</a></r>', "r"],
    ["nesting", "<r><a><b>1</b></a></r>", "r"],
    ["CDATA", "<r><a><![CDATA[x < y]]></a></r>", "r"],
    ["a comment", "<r><!-- note --><a>1</a></r>", "r"],
    ["mixed text", "<r>hello <a>1</a></r>", "r"],
    ["text only", "<r>hello</r>", "r"],
    ["a root with a child that has attributes and nesting", '<r><a x="1"><b/></a></r>', "r"],
  ])("is code for %s", (_name, text, root) => {
    expect(markupView(text)).toMatchObject({ kind: "code", language: "xml", root });
  });

  it("counts lines of the trimmed text", () => {
    expect(markupView('\n<r>\n  <a x="1">\n    <b>1</b>\n  </a>\n</r>\n')).toEqual({
      kind: "code",
      language: "xml",
      root: "r",
      lineCount: 5,
    });
  });

  it("tolerates a > inside an attribute value", () => {
    expect(markupView('<r><a title="x > y">1</a></r>')).toMatchObject({ kind: "code", root: "r" });
  });

  it("is code for a root holding comments, CDATA and a processing instruction", () => {
    expect(markupView("<r><?pi x?><!-- c --><![CDATA[<z>]]><a>1</a></r>")).toMatchObject({
      kind: "code",
      language: "xml",
    });
  });

  it("is prose when the root ends before the text does", () => {
    expect(markupView("<r><a>1</a></r><r><a>2</a></r>")).toEqual({ kind: "prose" });
  });
});
