/**
 * tool.kind → display label + icon. Scoped to the protocol's `ToolCallDetail` union
 * (shell/read/edit/write/search/tool) — POC_TO_APP_PLAN_UI.md §3 `timeline/tool-mapping.ts`.
 */

import type { ArgumentsCut, ImageAttachment, ToolCallDetail } from "@av-pi-studio/protocol";
import { Terminal, Eye, Pencil, FilePlus, Search, Wrench, type LucideIcon } from "lucide-react";
import { toolDetailText } from "./row-model.js";
import { argumentPreview, argumentsLayout } from "./tool-arguments.js";

const ICON_BY_KIND: Record<ToolCallDetail["kind"], LucideIcon> = {
  shell: Terminal,
  read: Eye,
  edit: Pencil,
  write: FilePlus,
  search: Search,
  tool: Wrench,
};

export function toolIcon(tool: ToolCallDetail): LucideIcon {
  return ICON_BY_KIND[tool.kind] ?? ICON_BY_KIND.tool;
}

const MCP_TOOL_PREFIX = "mcp__";
/** Pi's MCP resource tools (`dist/core/mcp-servers.js` `MCP_RESOURCE_TOOLS`). */
const MCP_RESOURCE_TOOLS = new Set([
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
]);

function isMcpToolName(name: string): boolean {
  return name.startsWith(MCP_TOOL_PREFIX) || MCP_RESOURCE_TOOLS.has(name);
}

/** `mcp__<server>__<tool>` → `<server> › <tool>` (split at the first `__` after the prefix). */
function mcpToolLabel(name: string): string {
  if (!name.startsWith(MCP_TOOL_PREFIX)) return name;
  const rest = name.slice(MCP_TOOL_PREFIX.length);
  const sep = rest.indexOf("__");
  if (sep <= 0 || sep + 2 >= rest.length) return name;
  return `${rest.slice(0, sep)} › ${rest.slice(sep + 2)}`;
}

/** Human label for a tool card header, e.g. "shell", "edit", or `<server> › <tool>` for an MCP
 * tool (`mcp__<server>__<tool>`). */
export function toolLabel(tool: ToolCallDetail): string {
  if (tool.kind === "tool") return mcpToolLabel(tool.name);
  return tool.kind;
}

/** One-line detail summary for a tool card (POC: `t.command || t.path || t.query || …`). */
export function toolSummary(tool: ToolCallDetail): string {
  return toolDetailText(tool);
}

/** File path a tool touched, if any — used to target `filesChanged` invalidation (§4.5). */
export function toolFilePath(tool: ToolCallDetail): string | null {
  switch (tool.kind) {
    case "read":
    case "write":
    case "edit":
      return tool.path ?? null;
    default:
      return null;
  }
}

/** True for tool kinds whose completion should invalidate open file/diff/explorer/git queries. */
export function toolMutatesFiles(tool: ToolCallDetail): boolean {
  return tool.kind === "write" || tool.kind === "edit" || tool.kind === "shell";
}

/**
 * Expandable detail body for a tool card, as an ordered list of labelled sections: the input
 * (`COMMAND`/`PATH`/`DIFF`/`QUERY` for built-in kinds, `ARGUMENTS` for `tool`), then `OUTPUT`, then
 * `IMAGES`. `diff` renders as a `<DiffView>`, `code` in a monospace block, `arguments` as the field
 * list. Empty array = header-only card with nothing worth expanding.
 */
export type ToolBodySection =
  | { kind: "diff"; label: string; patch: string }
  | { kind: "code"; label: string; text: string }
  | {
      kind: "arguments";
      label: string;
      arguments: unknown;
      cuts: readonly ArgumentsCut[] | undefined;
    }
  | { kind: "images"; label: string; images: readonly ImageAttachment[]; omitted: number };

const INPUT_LABEL: Record<Exclude<ToolCallDetail["kind"], "tool">, string> = {
  shell: "COMMAND",
  read: "PATH",
  write: "PATH",
  edit: "PATH",
  search: "QUERY",
};

export function toolBody(tool: ToolCallDetail): ToolBodySection[] {
  const sections: ToolBodySection[] = [];
  if (tool.kind === "tool") {
    if (argumentsLayout(tool.arguments, tool.argumentsCut)) {
      sections.push({
        kind: "arguments",
        label: "ARGUMENTS",
        arguments: tool.arguments,
        cuts: tool.argumentsCut,
      });
    }
  } else if (tool.kind === "edit" && tool.diff) {
    sections.push({ kind: "diff", label: "DIFF", patch: tool.diff });
  } else {
    const text = toolDetailText(tool);
    if (text) sections.push({ kind: "code", label: INPUT_LABEL[tool.kind], text });
  }
  if (tool.output) sections.push({ kind: "code", label: "OUTPUT", text: tool.output });
  if (tool.kind === "tool") {
    const images = tool.images ?? [];
    const omitted = tool.imagesOmitted ?? 0;
    if (images.length > 0 || omitted > 0) {
      sections.push({ kind: "images", label: "IMAGES", images, omitted });
    }
  }
  return sections;
}

/** Concise inline label shown in the collapsed header (basename for paths, first line for commands;
 * a `tool`'s name followed by its argument preview). */
export function toolInlineDetail(tool: ToolCallDetail): string {
  if (tool.kind === "tool") {
    const preview = argumentPreview(tool.arguments);
    return preview ? `${tool.name}  ${preview}` : tool.name;
  }
  const text = toolDetailText(tool);
  if (!text) return "";
  switch (tool.kind) {
    case "read":
    case "write":
    case "edit": {
      const parts = text.split("/");
      return parts[parts.length - 1] || text;
    }
    case "shell": {
      const firstLine = text.split("\n", 1)[0] ?? text;
      return firstLine;
    }
    default:
      return text;
  }
}

/** Muted argument preview shown after a `tool` card's name; empty for every other kind. */
export function toolArgumentPreview(tool: ToolCallDetail): string {
  return tool.kind === "tool" ? argumentPreview(tool.arguments) : "";
}

/** Badge label + single tint token for a tool card header (design spec § 04's one-token recipe —
 * text, background and border all derive from this one token via CSS `color-mix`, never split
 * across token families). Keep this table and `ICON_BY_KIND` as separate exports keyed by the
 * same union so the compiler flags a new protocol kind in both places. */
export type ToolBadge = { label: string; token: string };

// `statusSuccess`, never `success` — `success` aliases the accent color on dark theme variants
// (`theme/colors.ts` `buildDarkColors`), which would make the WRITE badge indistinguishable from
// READ/SHELL's tint. `statusInfo`, never `accent`/`accentBright`, for shell/read/search: the
// brand accent varies too much across variants to double as always-legible badge text — `accent`
// itself (`#2e5cb8` on the default dark theme) is too dark for good contrast against the card's
// dark surface (user feedback), and `accentBright` (`#a2b4d7`) fixed the contrast but read as too
// pale/washed out (user feedback again). `statusInfo` is a fixed, vivid, theme-invariant blue
// (`#3b82f6` dark / `#2563eb` light — same rationale and shape as `statusSuccess`/`statusWarning`),
// so it stays both legible and saturated in every variant without depending on the accent tint.
const BADGE_BY_KIND: Record<ToolCallDetail["kind"], ToolBadge> = {
  shell: { label: "SHELL", token: "statusInfo" },
  read: { label: "READ", token: "statusInfo" },
  write: { label: "WRITE", token: "statusSuccess" },
  edit: { label: "EDIT", token: "statusWarning" },
  search: { label: "SEARCH", token: "statusInfo" },
  tool: { label: "TOOL", token: "foregroundMuted" },
};

const MCP_BADGE: ToolBadge = { label: "MCP", token: "foregroundMuted" };

/** Badge for a tool card header. MCP tools (`mcp__*` and the resource tools) get `MCP`;
 * unrecognized/future kinds fall back to `tool`'s treatment. */
export function toolBadge(tool: ToolCallDetail): ToolBadge {
  if (tool.kind === "tool" && isMcpToolName(tool.name)) return MCP_BADGE;
  return BADGE_BY_KIND[tool.kind] ?? BADGE_BY_KIND.tool;
}

/** Added/removed line counts from a unified diff, ignoring the `+++`/`---` file-header lines.
 * Empty or absent diff → `{ added: 0, removed: 0 }`. */
export function toolDiffStats(diff: string | undefined): { added: number; removed: number } {
  if (!diff) return { added: 0, removed: 0 };
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added++;
    else if (line.startsWith("-")) removed++;
  }
  return { added, removed };
}

/** Line count for a tool's output, for the `output · N lines` strip. A trailing newline is a
 * terminator, not a phantom extra line (`"a\nb\n"` → 2); empty output → 0 (caller renders no
 * strip); a single blank line (`"\n"`) → 1. */
export function toolOutputLineCount(output: string | undefined): number {
  if (!output) return 0;
  const body = output.endsWith("\n") ? output.slice(0, -1) : output;
  return body.split("\n").length;
}

/**
 * Full, untruncated primary field for the redesigned tool card header (full `path`/`command`/…,
 * CSS-ellipsised rather than shortened to a basename/first line like `toolInlineDetail`). Re-export
 * under an explicit name so components read intent instead of reaching past this module for
 * `toolDetailText` directly.
 */
export { toolDetailText as toolPrimaryField };

/** Number of images a call carries, for the strip. */
export function toolImageCount(tool: ToolCallDetail): number {
  return tool.kind === "tool" ? (tool.images?.length ?? 0) : 0;
}

/**
 * Collapsed strip text: `output · N lines`, plus ` · N image(s)` when the call carries images; the
 * image part alone when there is no output; `null` when there is neither.
 */
export function toolStripText(tool: ToolCallDetail): string | null {
  const lines = toolOutputLineCount(tool.output);
  const images = toolImageCount(tool);
  const parts: string[] = [];
  if (lines > 0) parts.push(`output · ${lines} lines`);
  if (images > 0) parts.push(`${images} ${images === 1 ? "image" : "images"}`);
  return parts.length > 0 ? parts.join(" · ") : null;
}
