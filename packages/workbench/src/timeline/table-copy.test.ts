import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { describe, expect, it } from "vitest";
import { tableToCsv, tableToMarkdown, type TableHastNode } from "./table-copy.js";

type Props = Record<string, unknown>;

function text(value: string): TableHastNode {
  return { type: "text", value };
}

function el(
  tagName: string,
  properties: Props = {},
  children: readonly TableHastNode[] = [],
): TableHastNode {
  return { type: "element", tagName, properties, children };
}

/** A table the way remark-rehype emits it: whitespace text between sections, `align` on cells. */
function table(
  head: readonly TableHastNode[][],
  body: readonly TableHastNode[][],
  align: readonly (string | null)[] = [],
): TableHastNode {
  const row = (cells: readonly TableHastNode[][], tag: "th" | "td"): TableHastNode =>
    el(
      "tr",
      {},
      cells.flatMap((children, index) => [
        text("\n"),
        el(tag, align[index] ? { align: align[index] } : {}, children),
      ]),
    );
  const sections = [el("thead", {}, [text("\n"), row(head, "th")])];
  if (body.length > 0) {
    sections.push(
      el(
        "tbody",
        {},
        body.flatMap((cells) => [text("\n"), row(cells, "td")]),
      ),
    );
  }
  return el(
    "table",
    {},
    sections.flatMap((section) => [text("\n"), section]),
  );
}

/** Renders `markdown` with the app's remark/rehype plugins and returns the `table` node react-markdown hands over. */
function captureTableNodes(markdown: string): TableHastNode[] {
  const captured: TableHastNode[] = [];
  const element: ReactElement = createElement(
    ReactMarkdown,
    {
      remarkPlugins: [remarkGfm, remarkMath],
      rehypePlugins: [rehypeKatex],
      components: {
        table: ({ node }: { node?: TableHastNode }) => {
          if (node) captured.push(node);
          return null;
        },
      },
    },
    markdown,
  );
  renderToStaticMarkup(element);
  return captured;
}

describe("react-markdown hands the hast table to a custom `table` component", () => {
  it("passes the table element as `node`, including nested tables", () => {
    const nodes = captureTableNodes("> | a |\n> |---|\n> | 1 |\n\n- | b |\n  |---|\n  | 2 |\n");
    expect(nodes.map((node) => node.tagName)).toEqual(["table", "table"]);
    expect(tableToCsv(nodes[0])).toBe("a\r\n1");
    expect(tableToCsv(nodes[1])).toBe("b\r\n2");
  });

  it("round-trips a real table with alignment, escaped pipe and formatting", () => {
    const source = [
      "| Name | Qty | Note |",
      "| :--- | ---: | :---: |",
      "| **bold** `a\\|b` | 3 | [site](https://example.com) |",
      "| x \\| y | | *it* ~~gone~~ |",
    ].join("\n");
    const [node] = captureTableNodes(source);
    expect(tableToMarkdown(node)).toBe(
      [
        "| Name | Qty | Note |",
        "| :--- | ---: | :---: |",
        "| **bold** `a\\|b` | 3 | [site](https://example.com) |",
        "| x \\| y |  | *it* ~~gone~~ |",
      ].join("\n"),
    );
    // Serializing the serialization is stable.
    const [again] = captureTableNodes(tableToMarkdown(node));
    expect(tableToMarkdown(again)).toBe(tableToMarkdown(node));
  });

  it("keeps TeX source for math cells instead of the KaTeX markup", () => {
    const [node] = captureTableNodes("| f |\n|---|\n| $x^2$ |\n");
    expect(tableToMarkdown(node)).toBe("| f |\n| --- |\n| $x^2$ |");
    expect(tableToCsv(node)).toBe("f\r\nx^2");
  });
});

describe("tableToMarkdown", () => {
  it("writes the alignment row from each column's align", () => {
    const node = table(
      [[text("a")], [text("b")], [text("c")], [text("d")]],
      [[[text("1")], [text("2")], [text("3")], [text("4")]]],
      ["left", "right", "center", null],
    );
    expect(tableToMarkdown(node)).toBe(
      "| a | b | c | d |\n| :--- | ---: | :---: | --- |\n| 1 | 2 | 3 | 4 |",
    );
  });

  it("escapes a pipe in a cell", () => {
    const node = table([[text("a|b")]], [[[text("x | y")]]]);
    expect(tableToMarkdown(node)).toBe("| a\\|b |\n| --- |\n| x \\| y |");
  });

  it("escapes a pipe inside inline code", () => {
    const node = table([[text("h")]], [[[el("code", {}, [text("a|b")])]]]);
    expect(tableToMarkdown(node)).toBe("| h |\n| --- |\n| `a\\|b` |");
  });

  it("turns a newline in a cell, and <br>, into <br>", () => {
    const node = table([[text("h")]], [[[text("one\ntwo"), el("br"), text("three")]]]);
    expect(tableToMarkdown(node)).toBe("| h |\n| --- |\n| one<br>two<br>three |");
  });

  it("writes empty cells and pads short rows", () => {
    const node = table([[text("a")], [text("b")]], [[[], [text("2")]], [[text("1")]]]);
    expect(tableToMarkdown(node)).toBe("| a | b |\n| --- | --- |\n|  | 2 |\n| 1 |  |");
  });

  it("serializes a header-only table", () => {
    const node = table([[text("a")], [text("b")]], [], ["center", null]);
    expect(tableToMarkdown(node)).toBe("| a | b |\n| :---: | --- |");
  });

  it("keeps inline formatting as Markdown", () => {
    const node = table(
      [[text("h")]],
      [
        [
          [
            el("strong", {}, [text("b")]),
            text(" "),
            el("em", {}, [text("i")]),
            text(" "),
            el("a", { href: "https://x.test/a(b)" }, [text("l")]),
            text(" "),
            el("code", {}, [text("`k`")]),
          ],
        ],
      ],
    );
    expect(tableToMarkdown(node)).toBe(
      "| h |\n| --- |\n| **b** *i* [l](https://x.test/a%28b%29) `` `k` `` |",
    );
  });

  it("escapes literal Markdown characters in plain text", () => {
    const node = table([[text("h")]], [[[text("2 * 3 [x] snake_case _a_ <b>")]]]);
    expect(tableToMarkdown(node)).toBe(
      "| h |\n| --- |\n| 2 \\* 3 \\[x\\] snake_case \\_a\\_ \\<b> |",
    );
  });

  it("returns an empty string for a table without rows", () => {
    expect(tableToMarkdown(el("table"))).toBe("");
  });
});

describe("tableToCsv", () => {
  it("separates fields with commas and records with CRLF", () => {
    const node = table([[text("a")], [text("b")]], [[[text("1")], [text("2")]]]);
    expect(tableToCsv(node)).toBe("a,b\r\n1,2");
  });

  it("quotes fields with commas and doubles quotes", () => {
    const node = table([[text("a, b")]], [[[text('say "hi"')]]]);
    expect(tableToCsv(node)).toBe('"a, b"\r\n"say ""hi"""');
  });

  it("quotes a field with a newline and keeps the line break", () => {
    const node = table([[text("h")]], [[[text("one"), el("br"), text("two")]]]);
    expect(tableToCsv(node)).toBe('h\r\n"one\ntwo"');
  });

  it("does not escape pipes", () => {
    const node = table([[text("a|b")]], []);
    expect(tableToCsv(node)).toBe("a|b");
  });

  it("strips inline formatting and keeps image alt text", () => {
    const node = table(
      [[text("h")]],
      [
        [
          [
            el("strong", {}, [text("b")]),
            text(" "),
            el("a", { href: "https://x.test" }, [text("link")]),
            text(" "),
            el("img", { src: "x.png", alt: "pic" }),
          ],
        ],
      ],
    );
    expect(tableToCsv(node)).toBe("h\r\nb link pic");
  });

  it("writes empty cells and pads short rows", () => {
    const node = table([[text("a")], [text("b")]], [[[], [text("2")]], [[text("1")]]]);
    expect(tableToCsv(node)).toBe("a,b\r\n,2\r\n1,");
  });

  it("serializes a header-only table", () => {
    const node = table([[text("a")], [text("b")]], []);
    expect(tableToCsv(node)).toBe("a,b");
  });
});
