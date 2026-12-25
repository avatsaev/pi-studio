import { describe, expect, it } from "vitest";

import {
  buildMcpImportRequest,
  hasMcpImportEntries,
  mcpImportStatusLabel,
  parseMcpImport,
  parseMcpImportText,
  previewMcpImport,
  type McpImportRow,
} from "./mcp-import.js";

const CLAUDE_DESKTOP = JSON.stringify({
  mcpServers: {
    filesystem: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    },
    github: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
      env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" },
    },
    existing: {
      command: "node",
      args: ["server.js"],
    },
  },
});

const EXISTING = [{ name: "existing", entryHash: "hash-existing" }];

describe("parseMcpImport", () => {
  it("parses a pasted Claude Desktop config: two new, one replaces existing", () => {
    const result = parseMcpImport(CLAUDE_DESKTOP, EXISTING);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.format).toBe("config");
    expect(result.rows.map((row) => [row.name, row.status])).toEqual([
      ["filesystem", "new"],
      ["github", "new"],
      ["existing", "replaces"],
    ]);
    const replaces = result.rows[2]!;
    expect(replaces.existingName).toBe("existing");
    expect(replaces.existingEntryHash).toBe("hash-existing");
    expect(replaces.replace).toBe(false);
    expect(replaces.entry).toEqual({ command: "node", args: ["server.js"] });
  });

  it("accepts a bare name → entry map", () => {
    const text = JSON.stringify({
      alpha: { command: "npx", args: ["alpha"] },
      beta: { url: "https://mcp.example.com/mcp" },
    });
    const parsed = parseMcpImportText(text);
    expect(parsed).toEqual({
      ok: true,
      format: "map",
      servers: {
        alpha: { command: "npx", args: ["alpha"] },
        beta: { url: "https://mcp.example.com/mcp" },
      },
    });
    const result = parseMcpImport(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map((row) => row.status)).toEqual(["new", "new"]);
  });

  it("ignores other top-level keys of a whole Claude/Cursor-style config", () => {
    const result = parseMcpImport(
      JSON.stringify({
        globalShortcut: "Command+Space",
        mcpServers: { one: { command: "npx" } },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map((row) => row.name)).toEqual(["one"]);
  });
});

describe("per-row validation", () => {
  it("lists an invalid entry with its mirror reason and excludes it from the import", () => {
    const text = JSON.stringify({
      mcpServers: {
        good: { command: "npx" },
        legacy: { type: "sse", url: "http://example.com/sse" },
        broken: { url: "ftp://example.com/mcp" },
      },
    });
    const result = parseMcpImport(text);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byName = Object.fromEntries(result.rows.map((row) => [row.name, row]));
    expect(byName.good!.status).toBe("new");
    expect(byName.legacy!.status).toBe("invalid");
    expect(byName.legacy!.invalidReason).toContain("sse");
    expect(byName.broken!.status).toBe("invalid");
    expect(byName.broken!.invalidReason).toContain("url");

    const request = buildMcpImportRequest(result.rows);
    expect(request.servers).toEqual({ good: { command: "npx" } });
    expect(request.replace).toEqual({});
  });

  it("marks a bad server name invalid with the reason", () => {
    const rows = previewMcpImport({ "bad name": { command: "npx" } });
    expect(rows).toEqual([
      expect.objectContaining({
        name: "bad name",
        status: "invalid",
        invalidReason: expect.stringContaining("letters"),
      }),
    ]);
  });

  it("marks colliding pasted names invalid (Pi treats - and _ as the same)", () => {
    const rows = previewMcpImport({
      a_b: { command: "npx" },
      "a-b": { command: "npx" },
      other: { command: "npx" },
    });
    expect(rows[0]!.status).toBe("invalid");
    expect(rows[0]!.invalidReason).toContain("a-b");
    expect(rows[1]!.status).toBe("invalid");
    expect(rows[1]!.invalidReason).toContain("a_b");
    expect(rows[2]!.status).toBe("new");
  });

  it("matches an existing server by collision key and carries its hash", () => {
    const rows = previewMcpImport({ "a-b": { command: "npx" } }, [
      { name: "a_b", entryHash: "hash-underscore" },
    ]);
    expect(rows[0]).toEqual(
      expect.objectContaining({
        name: "a-b",
        status: "replaces",
        existingName: "a_b",
        existingEntryHash: "hash-underscore",
        replace: false,
      }),
    );
  });
});

describe("buildMcpImportRequest", () => {
  it("sends all new rows plus only the replaces rows the user opted in", () => {
    const result = parseMcpImport(CLAUDE_DESKTOP, EXISTING);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Before opting in: the two new servers only.
    expect(buildMcpImportRequest(result.rows)).toEqual({
      servers: {
        filesystem: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
        },
        github: {
          command: "npx",
          args: ["-y", "@modelcontextprotocol/server-github"],
          env: { GITHUB_TOKEN: "${GITHUB_TOKEN}" },
        },
      },
      replace: {},
    });

    // Opt the existing row in: all three, with the existing hash in replace.
    const opted: McpImportRow[] = result.rows.map((row) =>
      row.status === "replaces" ? { ...row, replace: true } : row,
    );
    const request = buildMcpImportRequest(opted);
    expect(Object.keys(request.servers).toSorted()).toEqual(["existing", "filesystem", "github"]);
    expect(request.replace).toEqual({ existing: "hash-existing" });
  });

  it("excludes invalid rows even if forced opted in", () => {
    const rows: McpImportRow[] = [
      {
        name: "bad",
        status: "invalid",
        invalidReason: "bad",
        replace: true,
      },
      { name: "ok", status: "new", entry: { command: "npx" }, replace: false },
    ];
    expect(buildMcpImportRequest(rows)).toEqual({
      servers: { ok: { command: "npx" } },
      replace: {},
    });
  });

  it("is empty (Import disabled) when nothing would be sent", () => {
    const result = parseMcpImport(JSON.stringify({ existing: { command: "node" } }), EXISTING);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(hasMcpImportEntries(result.rows)).toBe(false);
    const opted = result.rows.map((row) => ({ ...row, replace: true }));
    expect(hasMcpImportEntries(opted)).toBe(true);
  });
});

describe("parse errors and labels", () => {
  it("reports invalid JSON and non-object top-level values", () => {
    expect(parseMcpImport("{nope")).toEqual(
      expect.objectContaining({ ok: false, error: expect.stringContaining("not valid JSON") }),
    );
    expect(parseMcpImport("[]")).toEqual({
      ok: false,
      error: "Pasted JSON must be an object.",
    });
    expect(parseMcpImport(JSON.stringify({ mcpServers: [] }))).toEqual({
      ok: false,
      error: '"mcpServers" must be an object.',
    });
  });

  it("labels the three row statuses", () => {
    const result = parseMcpImport(CLAUDE_DESKTOP, EXISTING);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.rows.map(mcpImportStatusLabel)).toEqual(["New", "New", "Replaces existing"]);
    const renamed = previewMcpImport({ "a-b": { command: "npx" } }, [
      { name: "a_b", entryHash: "h" },
    ]);
    expect(mcpImportStatusLabel(renamed[0]!)).toBe('Replaces existing "a_b"');
    expect(mcpImportStatusLabel({ name: "x", status: "invalid", replace: false })).toBe("Invalid");
  });
});
