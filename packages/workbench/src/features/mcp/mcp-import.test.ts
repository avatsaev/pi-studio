import { describe, expect, it } from "vitest";

import {
  buildMcpImportRequest,
  hasMcpImportEntries,
  mcpImportPreview,
  mcpImportReplacePrefill,
  mcpImportStatusLabel,
  parseMcpImport,
  parseMcpImportText,
  previewMcpImport,
  reparseMcpImport,
  syncMcpImportOptIns,
  toggleMcpImportReplace,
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

describe("pasted server named __proto__ (finding 15)", () => {
  it("is refused with a visible reason and never previewed as New", () => {
    const text = '{"mcpServers":{"__proto__":{"command":"npx"}}}';
    const parsed = parseMcpImport(text, []);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rows).toHaveLength(1);
    const row = parsed.rows[0]!;
    expect(row.name).toBe("__proto__");
    expect(row.status).toBe("invalid");
    expect(row.invalidReason).toContain("__proto__");
    expect(mcpImportStatusLabel(row)).toBe("Invalid");
    expect(buildMcpImportRequest(parsed.rows)).toEqual({ servers: {}, replace: {} });
    expect(hasMcpImportEntries(parsed.rows)).toBe(false);
  });

  it("a hand-built row for __proto__ is still sent rather than dropped", () => {
    const request = buildMcpImportRequest([
      { name: "__proto__", status: "new", entry: { command: "npx" }, replace: false },
    ]);
    expect(Object.keys(request.servers)).toEqual(["__proto__"]);
    expect(JSON.stringify(request.servers)).toContain("__proto__");
  });

  it("also refuses it in a bare name map or when it replaces an existing server", () => {
    for (const text of [
      '{"__proto__":{"command":"npx"}}',
      '{"mcpServers":{"__proto__":{"url":"https://example.com/mcp"}}}',
    ]) {
      const parsed = parseMcpImport(text, [{ name: "__proto__", entryHash: "h" }]);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) return;
      expect(parsed.rows[0]).toMatchObject({
        name: "__proto__",
        status: "invalid",
        replace: false,
      });
      expect(parsed.rows[0]?.invalidReason).toBeTruthy();
    }
  });
});

describe("dialog preview state (findings 11 and 12)", () => {
  it("keeps Replace ticks of the rows that remain when the pasted text is edited", () => {
    let optedIn = new Map<string, string>();
    const first = mcpImportPreview(CLAUDE_DESKTOP, EXISTING, optedIn);
    expect(first.parseError).toBeNull();
    expect(first.rows[2]).toMatchObject({ name: "existing", status: "replaces", replace: false });

    optedIn = toggleMcpImportReplace(optedIn, "existing", true, "hash-existing");
    const ticked = mcpImportPreview(CLAUDE_DESKTOP, EXISTING, optedIn);
    expect(ticked.rows.map((row) => row.replace)).toEqual([false, false, true]);

    const editedText = JSON.stringify({
      mcpServers: {
        filesystem: { command: "npx" },
        github: { command: "npx" },
        existing: { command: "node", args: ["server.js"], env: { TOKEN: "${T}" } },
      },
    });
    const edited = mcpImportPreview(editedText, EXISTING, optedIn);
    expect(edited.rows.map((row) => [row.name, row.status, row.replace])).toEqual([
      ["filesystem", "new", false],
      ["github", "new", false],
      ["existing", "replaces", true],
    ]);

    // Untoggling clears the tick.
    optedIn = toggleMcpImportReplace(optedIn, "existing", false, "hash-existing");
    const unticked = mcpImportPreview(editedText, EXISTING, optedIn);
    expect(unticked.rows[2]?.replace).toBe(false);
  });

  it("follows changes to the server list while the dialog is open", () => {
    const text = JSON.stringify({
      mcpServers: {
        filesystem: { command: "npx" },
        existing: { command: "node" },
      },
    });
    const before = mcpImportPreview(text, EXISTING, new Map());
    expect(before.rows[0]).toMatchObject({ name: "filesystem", status: "new" });
    expect(before.rows[1]).toMatchObject({ name: "existing", status: "replaces" });

    let optedIn = toggleMcpImportReplace(new Map(), "existing", true, "hash-existing");
    const afterServerAdded = mcpImportPreview(
      text,
      [...EXISTING, { name: "filesystem", entryHash: "hash-fs" }],
      optedIn,
    );
    expect(afterServerAdded.rows[0]).toMatchObject({
      name: "filesystem",
      status: "replaces",
      replace: false,
    });
    expect(afterServerAdded.rows[1]).toMatchObject({
      name: "existing",
      status: "replaces",
      replace: true,
    });

    // Removing an existing server makes its row New, so its tick no longer sends a replace.
    optedIn = toggleMcpImportReplace(optedIn, "filesystem", true, "hash-fs");
    const afterServerRemoved = mcpImportPreview(text, [], optedIn);
    expect(afterServerRemoved.rows.map((row) => [row.name, row.status, row.replace])).toEqual([
      ["filesystem", "new", false],
      ["existing", "new", false],
    ]);
  });

  it("unticks a row when the existing server's hash changes (must-fix 1)", () => {
    const text = JSON.stringify({ mcpServers: { existing: { command: "node" } } });
    let optedIn = toggleMcpImportReplace(new Map(), "existing", true, "hash-existing");
    expect(mcpImportPreview(text, EXISTING, optedIn).rows[0]).toMatchObject({
      status: "replaces",
      replace: true,
    });

    const changed = [{ name: "existing", entryHash: "hash-new" }];
    const preview = mcpImportPreview(text, changed, optedIn);
    expect(preview.rows[0]).toMatchObject({ status: "replaces", replace: false });
    expect(buildMcpImportRequest(preview.rows)).toEqual({ servers: {}, replace: {} });

    optedIn = syncMcpImportOptIns(text, changed, optedIn);
    expect(optedIn.has("existing")).toBe(false);
    // The old hash coming back later still needs a fresh tick.
    expect(mcpImportPreview(text, EXISTING, optedIn).rows[0]?.replace).toBe(false);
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

describe("mcpImportReplacePrefill (an invalid row's Replace via Paste JSON)", () => {
  it("puts the server's name in place inside an mcpServers block, body left for the paste", () => {
    const prefill = mcpImportReplacePrefill("hand-written");
    expect(JSON.parse(prefill)).toEqual({
      mcpServers: { "hand-written": {} },
    });
    // The empty body is not a valid entry: the row previews as invalid with the mirror's
    // reason until the user completes the paste.
    const parsed = parseMcpImport(prefill, []);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rows[0]).toMatchObject({ name: "hand-written", status: "invalid" });
    expect(parsed.rows[0]?.invalidReason).toContain("command");
  });
});

describe("reparseMcpImport (edited text keeps per-row opt-ins)", () => {
  it("keeps a Replace tick for the same pasted name across an edit", () => {
    const first = parseMcpImport(CLAUDE_DESKTOP, EXISTING);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const opted = first.rows.map((row, index) => (index === 2 ? { ...row, replace: true } : row));

    const edited = reparseMcpImport(
      JSON.stringify({
        mcpServers: {
          filesystem: { command: "npx" },
          github: { command: "npx" },
          existing: { command: "node", env: { TOKEN: "${T}" } },
        },
      }),
      EXISTING,
      opted,
    );
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.rows[2]).toMatchObject({ name: "existing", status: "replaces", replace: true });
    expect(edited.rows[0]?.replace).toBe(false);
  });

  it("does not carry a stale opt-in into a different name or an invalid row", () => {
    const first = parseMcpImport(CLAUDE_DESKTOP, EXISTING);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const opted = first.rows.map((row) =>
      row.name === "existing" ? { ...row, replace: true } : row,
    );

    const renamed = reparseMcpImport(
      JSON.stringify({ mcpServers: { other: { command: "node" } } }),
      EXISTING,
      opted,
    );
    expect(renamed.ok).toBe(true);
    if (!renamed.ok) return;
    expect(renamed.rows).toEqual([
      { name: "other", status: "new", entry: { command: "node" }, replace: false },
    ]);

    const broken = reparseMcpImport("{nope", EXISTING, opted);
    expect(broken.ok).toBe(false);
  });

  it("behaves like parseMcpImport with no previous rows", () => {
    const parsed = reparseMcpImport(CLAUDE_DESKTOP, EXISTING, []);
    expect(parsed).toEqual(parseMcpImport(CLAUDE_DESKTOP, EXISTING));
  });
});
