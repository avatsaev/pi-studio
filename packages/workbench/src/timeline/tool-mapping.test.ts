import { describe, expect, it } from "vitest";
import {
  toolArgumentPreview,
  toolBody,
  toolInlineDetail,
  toolLabel,
  toolStripText,
  toolBadge,
  toolDiffStats,
  toolOutputLineCount,
  toolPrimaryField,
} from "./tool-mapping.js";

describe("toolBody", () => {
  it("returns [] for a tool with no input detail and no output", () => {
    expect(toolBody({ kind: "shell" })).toEqual([]);
    expect(toolBody({ kind: "tool", name: "x" })).toEqual([]);
    expect(toolBody({ kind: "tool", name: "x", arguments: {} })).toEqual([]);
  });

  it("labels the input section by what it holds", () => {
    expect(toolBody({ kind: "shell", command: "ls" })).toEqual([
      { kind: "code", label: "COMMAND", text: "ls" },
    ]);
    expect(toolBody({ kind: "read", path: "/a" })[0]?.label).toBe("PATH");
    expect(toolBody({ kind: "write", path: "/a" })[0]?.label).toBe("PATH");
    expect(toolBody({ kind: "edit", path: "/a" })[0]?.label).toBe("PATH");
    expect(toolBody({ kind: "search", query: "q" })[0]?.label).toBe("QUERY");
  });

  it("appends a labelled output section after the input", () => {
    expect(toolBody({ kind: "shell", command: "ls -la", output: "total 0" })).toEqual([
      { kind: "code", label: "COMMAND", text: "ls -la" },
      { kind: "code", label: "OUTPUT", text: "total 0" },
    ]);
    expect(toolBody({ kind: "shell", output: "total 0" })).toEqual([
      { kind: "code", label: "OUTPUT", text: "total 0" },
    ]);
  });

  it("renders the edit diff as a DIFF section, then output, never the raw diff text twice", () => {
    expect(toolBody({ kind: "edit", path: "/a.txt", diff: "+line", output: "ok" })).toEqual([
      { kind: "diff", label: "DIFF", patch: "+line" },
      { kind: "code", label: "OUTPUT", text: "ok" },
    ]);
  });

  it("gives a tool call ARGUMENTS, OUTPUT and IMAGES in order", () => {
    const sections = toolBody({
      kind: "tool",
      name: "probe",
      arguments: { city: "Paris" },
      argumentsCut: [{ path: "/city", omittedBytes: 1 }],
      output: "sunny",
      images: [{ mimeType: "image/png", data: "AA" }],
      imagesOmitted: 2,
    });
    expect(sections.map((x) => x.label)).toEqual(["ARGUMENTS", "OUTPUT", "IMAGES"]);
    expect(sections[0]).toMatchObject({ kind: "arguments", arguments: { city: "Paris" } });
    expect(sections[2]).toMatchObject({ kind: "images", omitted: 2 });
  });

  it("shows only IMAGES for a result with only images, and for omitted-only images", () => {
    expect(
      toolBody({ kind: "tool", name: "p", images: [{ data: "AA", mimeType: "image/png" }] }).map(
        (x) => x.label,
      ),
    ).toEqual(["IMAGES"]);
    expect(toolBody({ kind: "tool", name: "p", imagesOmitted: 1 }).map((x) => x.label)).toEqual([
      "IMAGES",
    ]);
  });
});

describe("toolInlineDetail / toolStripText", () => {
  it("gives a tool call its name and argument preview", () => {
    expect(
      toolInlineDetail({ kind: "tool", name: "probe", arguments: { city: "Paris", d: 3 } }),
    ).toBe("probe  city: Paris · d: 3");
    expect(toolInlineDetail({ kind: "tool", name: "probe" })).toBe("probe");
    expect(toolArgumentPreview({ kind: "shell", command: "ls" })).toBe("");
  });

  it("adds the image count to the output strip", () => {
    const img = { mimeType: "image/png", data: "AA" };
    expect(toolStripText({ kind: "tool", name: "p", output: "a\nb", images: [img] })).toBe(
      "output · 2 lines · 1 image",
    );
    expect(toolStripText({ kind: "tool", name: "p", images: [img, img] })).toBe("2 images");
    expect(toolStripText({ kind: "shell", output: "a" })).toBe("output · 1 lines");
    expect(toolStripText({ kind: "shell" })).toBeNull();
  });
});

describe("toolLabel", () => {
  it("turns mcp__<server>__<tool> into <server> › <tool>, splitting at the first __ after the prefix", () => {
    expect(toolLabel({ kind: "tool", name: "mcp__a__b__c" })).toBe("a › b__c");
    expect(toolLabel({ kind: "tool", name: "mcp__docs__search" })).toBe("docs › search");
  });

  it("leaves non-MCP tool names and built-in kinds alone", () => {
    expect(toolLabel({ kind: "tool", name: "probe" })).toBe("probe");
    expect(toolLabel({ kind: "tool", name: "mcp__onlyserver" })).toBe("mcp__onlyserver");
    expect(toolLabel({ kind: "tool", name: "list_mcp_resources" })).toBe("list_mcp_resources");
    expect(toolLabel({ kind: "shell" })).toBe("shell");
  });
});

describe("toolBadge", () => {
  it("maps every ToolCallDetail kind to its documented label + tint token", () => {
    expect(toolBadge({ kind: "shell" })).toEqual({ label: "SHELL", token: "statusInfo" });
    expect(toolBadge({ kind: "read" })).toEqual({ label: "READ", token: "statusInfo" });
    expect(toolBadge({ kind: "write" })).toEqual({ label: "WRITE", token: "statusSuccess" });
    expect(toolBadge({ kind: "edit" })).toEqual({ label: "EDIT", token: "statusWarning" });
    expect(toolBadge({ kind: "search" })).toEqual({ label: "SEARCH", token: "statusInfo" });
    expect(toolBadge({ kind: "tool", name: "x" })).toEqual({
      label: "TOOL",
      token: "foregroundMuted",
    });
  });

  it("gives mcp__* and the MCP resource tools the MCP badge", () => {
    expect(toolBadge({ kind: "tool", name: "mcp__docs__search" })).toEqual({
      label: "MCP",
      token: "foregroundMuted",
    });
    expect(toolBadge({ kind: "tool", name: "list_mcp_resources" }).label).toBe("MCP");
    expect(toolBadge({ kind: "tool", name: "list_mcp_resource_templates" }).label).toBe("MCP");
    expect(toolBadge({ kind: "tool", name: "read_mcp_resource" }).label).toBe("MCP");
    expect(toolBadge({ kind: "tool", name: "probe" }).label).toBe("TOOL");
  });

  it("falls back to the tool treatment for an unrecognized kind without throwing", () => {
    const unknown = { kind: "future-kind" } as unknown as Parameters<typeof toolBadge>[0];
    expect(toolBadge(unknown)).toEqual({ label: "TOOL", token: "foregroundMuted" });
  });

  it("never returns the bare `success` token", () => {
    for (const tool of [
      { kind: "shell" },
      { kind: "read" },
      { kind: "write" },
      { kind: "edit" },
      { kind: "search" },
      { kind: "tool", name: "x" },
    ] as const) {
      expect(toolBadge(tool).token).not.toBe("success");
    }
  });
});

describe("toolDiffStats", () => {
  it("counts +/- body lines and ignores the +++/--- file headers", () => {
    const diff =
      "--- a.txt\n+++ a.txt\n@@ -1,2 +1,2 @@\n-old1\n-old2\n+new1\n+new2\n+new3\n unchanged";
    expect(toolDiffStats(diff)).toEqual({ added: 3, removed: 2 });
  });

  it("yields zeros for a diff with no changed lines, an empty string, and undefined", () => {
    expect(toolDiffStats("--- a.txt\n+++ a.txt\n@@ -1 +1 @@\n unchanged")).toEqual({
      added: 0,
      removed: 0,
    });
    expect(toolDiffStats("")).toEqual({ added: 0, removed: 0 });
    expect(toolDiffStats(undefined)).toEqual({ added: 0, removed: 0 });
  });
});

describe("toolOutputLineCount", () => {
  it("counts lines without a trailing-newline phantom line", () => {
    expect(toolOutputLineCount("a\nb")).toBe(2);
    expect(toolOutputLineCount("a\nb\n")).toBe(2);
  });

  it("treats empty output as zero lines and a single newline as one blank line", () => {
    expect(toolOutputLineCount("")).toBe(0);
    expect(toolOutputLineCount(undefined)).toBe(0);
    expect(toolOutputLineCount("\n")).toBe(1);
  });
});

describe("toolPrimaryField", () => {
  it("returns the full, untruncated value — not a basename or first line", () => {
    expect(toolPrimaryField({ kind: "read", path: "/a/very/long/nested/path/file.ts" })).toBe(
      "/a/very/long/nested/path/file.ts",
    );
    expect(toolPrimaryField({ kind: "shell", command: "echo one\necho two" })).toBe(
      "echo one\necho two",
    );
  });
});
