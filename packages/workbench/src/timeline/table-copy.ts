/**
 * Serializes a rendered GFM table from its hast node — the `node` prop react-markdown passes to a
 * custom `table` component — so "Copy as Markdown" / "Copy as CSV" read the Markdown AST rather
 * than the DOM. Pure and framework-free.
 *
 * The node shape is declared structurally (instead of importing `hast`) because `@types/hast` is
 * not a dependency of this package; react-markdown's `Element` is assignable to it.
 */

/** The slice of a hast node this module reads; text, comments and elements all fit. */
export interface TableHastNode {
  readonly type: string;
  readonly tagName?: string;
  readonly value?: string;
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly children?: readonly TableHastNode[];
}

type CellAlign = "left" | "right" | "center" | null;

interface TableModel {
  /** Header row first, then body rows; every row padded to `align.length` cells. */
  readonly rows: readonly (readonly TableHastNode[])[];
  readonly align: readonly CellAlign[];
}

function isElement(node: TableHastNode, tagName: string): boolean {
  return node.type === "element" && node.tagName === tagName;
}

function elementChildren(node: TableHastNode, tagName: string): TableHastNode[] {
  return (node.children ?? []).filter((child) => isElement(child, tagName));
}

function parseAlign(cell: TableHastNode): CellAlign {
  const value = cell.properties?.align;
  return value === "left" || value === "right" || value === "center" ? value : null;
}

/** Header row, body rows and per-column alignment; `rows[0]` is the header. */
function readTable(table: TableHastNode): TableModel {
  const rowNodes: TableHastNode[] = [];
  for (const child of table.children ?? []) {
    if (isElement(child, "tr")) rowNodes.push(child);
    else if (isElement(child, "thead") || isElement(child, "tbody") || isElement(child, "tfoot")) {
      rowNodes.push(...elementChildren(child, "tr"));
    }
  }
  const rows = rowNodes.map((row) =>
    (row.children ?? []).filter((cell) => isElement(cell, "th") || isElement(cell, "td")),
  );
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0);
  // remark-gfm's `align` is per column and lands on every cell of the column; read it from the
  // first row that carries one.
  const align: CellAlign[] = Array.from({ length: columns }, () => null);
  for (const row of rows) {
    row.forEach((cell, index) => {
      align[index] ??= parseAlign(cell);
    });
  }
  return { rows, align };
}

function classNames(node: TableHastNode): readonly string[] {
  const value = node.properties?.className;
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "string" ? value.split(/\s+/) : [];
}

/** The TeX source rehype-katex keeps in a `<annotation encoding="application/x-tex">`. */
function findTexSource(node: TableHastNode): string | null {
  if (isElement(node, "annotation")) return plainText(node);
  for (const child of node.children ?? []) {
    const found = findTexSource(child);
    if (found !== null) return found;
  }
  return null;
}

/** Rendered text of a node with all formatting dropped; `<br>` becomes a newline. */
function plainText(node: TableHastNode): string {
  if (node.type === "text") return node.value ?? "";
  if (node.type !== "element") return "";
  if (node.tagName === "br") return "\n";
  if (node.tagName === "img") return String(node.properties?.alt ?? "");
  if (classNames(node).includes("katex")) return findTexSource(node) ?? "";
  return (node.children ?? []).map(plainText).join("");
}

// --- CSV ---------------------------------------------------------------------------------------

function csvField(text: string): string {
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * RFC 4180 CSV of a table: comma-separated, CRLF between records, fields containing a quote,
 * comma or line break (or edge whitespace) quoted with `"` doubled. Inline formatting is
 * stripped; a `<br>` inside a cell becomes a line break inside the quoted field.
 */
export function tableToCsv(table: TableHastNode): string {
  const { rows, align } = readTable(table);
  return rows
    .map((row) =>
      align.map((_, index) => csvField(row[index] ? plainText(row[index]).trim() : "")).join(","),
    )
    .join("\r\n");
}

// --- Markdown ----------------------------------------------------------------------------------

/** Escapes text so it renders literally inside a pipe-table cell. */
function escapeMarkdownText(text: string): string {
  return text
    .replace(/[\\|`*[\]~]/g, "\\$&")
    .replace(/(^|[^\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, (match) => match.replace("_", "\\_"))
    .replace(/<(?=[A-Za-z/!?])/g, "\\<")
    .replace(/\r?\n/g, "<br>");
}

/** Inline code span: a fence one backtick longer than any run inside; pipes stay escaped. */
function markdownCode(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const padded = text.startsWith("`") || text.endsWith("`") ? ` ${text} ` : text;
  return `${fence}${padded.replaceAll("|", "\\|").replace(/\r?\n/g, " ")}${fence}`;
}

/** Percent-encodes the characters that would end a Markdown link destination early. */
function escapeDestination(url: string): string {
  return url.replace(
    /[()\s]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
  );
}

function markdownChildren(node: TableHastNode): string {
  return (node.children ?? []).map(markdownInline).join("");
}

function wrap(mark: string, inner: string): string {
  return inner.trim() === "" ? inner : `${mark}${inner}${mark}`;
}

/** One inline node as Markdown: emphasis, code, links and images keep their syntax. */
function markdownInline(node: TableHastNode): string {
  if (node.type === "text") return escapeMarkdownText(node.value ?? "");
  if (node.type !== "element") return "";
  switch (node.tagName) {
    case "br":
      return "<br>";
    case "strong":
    case "b":
      return wrap("**", markdownChildren(node));
    case "em":
    case "i":
      return wrap("*", markdownChildren(node));
    case "del":
    case "s":
      return wrap("~~", markdownChildren(node));
    case "code":
      return markdownCode(plainText(node));
    case "a": {
      const href = node.properties?.href;
      const label = markdownChildren(node);
      return typeof href === "string" && href !== ""
        ? `[${label}](${escapeDestination(href)})`
        : label;
    }
    case "img": {
      const src = node.properties?.src;
      const alt = escapeMarkdownText(String(node.properties?.alt ?? ""));
      return typeof src === "string" && src !== "" ? `![${alt}](${escapeDestination(src)})` : alt;
    }
    default:
      if (classNames(node).includes("katex")) {
        const tex = findTexSource(node);
        return tex === null ? "" : `$${tex.replaceAll("|", "\\|")}$`;
      }
      return markdownChildren(node);
  }
}

function alignmentCell(align: CellAlign): string {
  switch (align) {
    case "left":
      return ":---";
    case "right":
      return "---:";
    case "center":
      return ":---:";
    default:
      return "---";
  }
}

function pipeLine(cells: readonly string[]): string {
  return `| ${cells.join(" | ")} |`;
}

/**
 * GFM pipe table of a table: header row, alignment row (`:---`, `---:`, `:---:` or `---`), body
 * rows. `|` in a cell is escaped as `\|` and a line break becomes `<br>`; emphasis, code, links
 * and images are written back as Markdown, so the result renders like the original.
 */
export function tableToMarkdown(table: TableHastNode): string {
  const { rows, align } = readTable(table);
  if (rows.length === 0) return "";
  const render = (row: readonly TableHastNode[]): string =>
    pipeLine(align.map((_, index) => (row[index] ? markdownChildren(row[index]).trim() : "")));
  const [header = [], ...body] = rows;
  return [render(header), pipeLine(align.map(alignmentCell)), ...body.map(render)].join("\n");
}
