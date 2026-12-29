import { describe, expect, it } from "vitest";

import {
  MAX_ENTRY_BYTES,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ENTRIES,
  canonicalJson,
  entryHash,
  importMcpServers,
  patchMcpServer,
  removeMcpServer,
  saveMcpServer,
  setMcpOptions,
  type McpConfigDocument,
} from "./mcp-operations.js";

function docWith(
  servers: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): McpConfigDocument {
  return { $schema: "https://example.com/mcp.schema.json", mcpServers: servers, ...extra };
}

function serversOf(doc: McpConfigDocument): Record<string, unknown> {
  return doc.mcpServers as Record<string, unknown>;
}

describe("canonicalJson / entryHash", () => {
  it("sorts keys recursively, drops whitespace, keeps array order", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, 1] } })).toBe('{"a":{"c":[3,1],"d":2},"b":1}');
    expect(canonicalJson({ a: 1, b: [1, 2] })).not.toBe(canonicalJson({ a: 1, b: [2, 1] }));
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(canonicalJson([undefined])).toBe("[null]");
  });

  it("hashes the canonical form as a 64-char sha256 hex", () => {
    const a = { command: "npx", args: ["-y", "pkg"], env: { B: "2", A: "1" } };
    const b = { env: { A: "1", B: "2" }, args: ["-y", "pkg"], command: "npx" };
    expect(entryHash(a)).toBe(entryHash(b));
    expect(entryHash(a)).toMatch(/^[0-9a-f]{64}$/);
    expect(entryHash(a)).not.toBe(entryHash({ ...a, args: ["-y", "other"] }));
    expect(entryHash({ command: "npx" })).not.toBe(entryHash({ command: "npx", enabled: true }));
  });
});

describe("saveMcpServer", () => {
  it("adds a valid stdio or HTTP entry and keeps unknown input fields", () => {
    const doc = docWith({ existing: { command: "old" } }, { custom: "top" });
    const result = saveMcpServer(doc, {
      name: "fs",
      mode: "add",
      entry: {
        command: "npx",
        args: ["-y", "server-fs"],
        env: { KEY: "value" },
        futureField: { keep: true },
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(serversOf(result.doc))).toEqual(["existing", "fs"]);
    expect(serversOf(result.doc).fs).toEqual({
      command: "npx",
      args: ["-y", "server-fs"],
      env: { KEY: "value" },
      futureField: { keep: true },
    });
    expect(result.doc.$schema).toBe("https://example.com/mcp.schema.json");
    expect(result.doc.custom).toBe("top");
    // The input document is never mutated.
    expect(Object.keys(serversOf(doc))).toEqual(["existing"]);
  });

  it("refuses invalid names and invalid entries", () => {
    const doc = docWith({});
    expect(
      saveMcpServer(doc, { name: "bad name", mode: "add", entry: { command: "node" } }),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(
      saveMcpServer(doc, {
        name: "both",
        mode: "add",
        entry: { command: "node", url: "https://example.com/mcp" },
      }),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(
      saveMcpServer(doc, {
        name: "sse",
        mode: "add",
        entry: { url: "https://x/mcp", type: "sse" },
      }),
    ).toMatchObject({ ok: false, error: "invalid" });
    expect(
      saveMcpServer(doc, {
        name: "plain-http",
        mode: "add",
        entry: { url: "http://example.com/mcp", auth: { provider: "github" } },
      }),
    ).toMatchObject({ ok: false, error: "invalid" });
  });

  it("refuses an entry over 64 KiB with too_large", () => {
    const entry = { command: "node", description: "x".repeat(MAX_ENTRY_BYTES) };
    expect(saveMcpServer(docWith({}), { name: "big", mode: "add", entry })).toMatchObject({
      ok: false,
      error: "too_large",
    });
    // Just under the cap is accepted.
    const under = { command: "node", description: "x".repeat(MAX_ENTRY_BYTES - 100) };
    expect(saveMcpServer(docWith({}), { name: "big", mode: "add", entry: under }).ok).toBe(true);
  });

  it("refuses `add` when a colliding name exists (`-` and `_` collide)", () => {
    const doc = docWith({ "a-b": { command: "node" } });
    expect(
      saveMcpServer(doc, { name: "a_b", mode: "add", entry: { command: "node" } }),
    ).toMatchObject({ ok: false, error: "exists" });
    expect(
      saveMcpServer(doc, { name: "a-b", mode: "add", entry: { command: "node" } }),
    ).toMatchObject({ ok: false, error: "exists" });
  });

  it("replace checks the hash (not_found / stale / invalid missing hash)", () => {
    const entry = { command: "node" };
    const doc = docWith({ srv: entry });
    expect(
      saveMcpServer(doc, {
        name: "missing",
        mode: "replace",
        entry,
        expectedHash: entryHash(entry),
      }),
    ).toMatchObject({ ok: false, error: "not_found" });
    expect(saveMcpServer(doc, { name: "srv", mode: "replace", entry })).toMatchObject({
      ok: false,
      error: "invalid",
    });
    expect(
      saveMcpServer(doc, {
        name: "srv",
        mode: "replace",
        entry,
        expectedHash: entryHash({ command: "other" }),
      }),
    ).toMatchObject({ ok: false, error: "stale" });
  });

  it("replace keeps oauth, mirror-unknown keys and the stored key position", () => {
    const stored = {
      command: "old",
      args: ["--old"],
      oauth: { clientId: "cid", clientSecret: "csecret" },
      futureField: { kept: 1 },
    };
    const doc = docWith({ first: { command: "one" }, srv: stored, last: { command: "last" } });
    const result = saveMcpServer(doc, {
      name: "srv",
      mode: "replace",
      entry: { command: "new", args: ["--new"], exposure: "direct" },
      expectedHash: entryHash(stored),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(serversOf(result.doc))).toEqual(["first", "srv", "last"]);
    const updated = serversOf(result.doc).srv as Record<string, unknown>;
    expect(updated).toEqual({
      command: "new",
      args: ["--new"],
      exposure: "direct",
      oauth: { clientId: "cid", clientSecret: "csecret" },
      futureField: { kept: 1 },
    });
  });

  it("keeps secrets named in keepSecrets from the stored entry; a missing key is invalid", () => {
    const stored = {
      command: "node",
      env: { API_KEY: "stored-secret", OTHER: "stored-other" },
      headers: { Authorization: "Bearer stored" },
    };
    const doc = docWith({ srv: stored });
    const result = saveMcpServer(doc, {
      name: "srv",
      mode: "replace",
      entry: { command: "node", env: { API_KEY: "REPLACED-SENTINEL" } },
      expectedHash: entryHash(stored),
      keepSecrets: { env: ["API_KEY", "OTHER"], headers: ["Authorization"] },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(serversOf(result.doc).srv).toEqual({
      command: "node",
      env: { API_KEY: "stored-secret", OTHER: "stored-other" },
      headers: { Authorization: "Bearer stored" },
    });

    expect(
      saveMcpServer(doc, {
        name: "srv",
        mode: "replace",
        entry: { command: "node" },
        expectedHash: entryHash(stored),
        keepSecrets: { env: ["ABSENT"] },
      }),
    ).toMatchObject({ ok: false, error: "invalid" });

    expect(
      saveMcpServer(doc, {
        name: "srv",
        mode: "replace",
        entry: { command: "node" },
        expectedHash: entryHash(stored),
        keepSecrets: { headers: ["X-Missing"] },
      }),
    ).toMatchObject({ ok: false, error: "invalid" });
  });
});

describe("patchMcpServer", () => {
  const stored = { command: "node", enabled: false, exposure: "codemode", description: "d" };
  const doc = docWith({ srv: stored, other: { command: "other" } });

  it("enabled: true deletes the key; enabled: false sets it", () => {
    const on = patchMcpServer(doc, {
      name: "srv",
      expectedHash: entryHash(stored),
      enabled: true,
    });
    expect(on.ok).toBe(true);
    if (!on.ok) return;
    const updated = serversOf(on.doc).srv as Record<string, unknown>;
    expect("enabled" in updated).toBe(false);
    expect(updated.exposure).toBe("codemode");

    const off = patchMcpServer(doc, {
      name: "srv",
      expectedHash: entryHash(stored),
      enabled: false,
    });
    expect(off.ok).toBe(true);
    if (!off.ok) return;
    expect(serversOf(off.doc).srv).toMatchObject({ enabled: false });
    expect(Object.keys(serversOf(off.doc))).toEqual(["srv", "other"]);
  });

  it("exposure: null deletes the key; a value sets it", () => {
    const reset = patchMcpServer(doc, {
      name: "srv",
      expectedHash: entryHash(stored),
      exposure: null,
    });
    expect(reset.ok).toBe(true);
    if (!reset.ok) return;
    const updated = serversOf(reset.doc).srv as Record<string, unknown>;
    expect("exposure" in updated).toBe(false);

    const set = patchMcpServer(doc, {
      name: "srv",
      expectedHash: entryHash(stored),
      exposure: "deferred",
    });
    expect(set.ok).toBe(true);
    if (!set.ok) return;
    expect(serversOf(set.doc).srv).toMatchObject({ exposure: "deferred" });
  });

  it("refuses not_found, stale, invalid exposure and invalid stored entries", () => {
    expect(patchMcpServer(doc, { name: "nope", expectedHash: "x", enabled: true })).toMatchObject({
      ok: false,
      error: "not_found",
    });
    expect(
      patchMcpServer(doc, { name: "srv", expectedHash: "wrong", enabled: true }),
    ).toMatchObject({ ok: false, error: "stale" });
    expect(
      patchMcpServer(doc, {
        name: "srv",
        expectedHash: entryHash(stored),
        // @ts-expect-error not a canonical exposure
        exposure: "bogus",
      }),
    ).toMatchObject({ ok: false, error: "invalid" });

    const broken = { command: "x", url: "https://example.com/mcp" };
    expect(
      patchMcpServer(docWith({ broken }), {
        name: "broken",
        expectedHash: entryHash(broken),
        enabled: false,
      }),
    ).toMatchObject({ ok: false, error: "invalid" });
  });
});

describe("removeMcpServer", () => {
  it("deletes only the target entry after a hash check", () => {
    const srv = { command: "node" };
    const doc = docWith({ first: { command: "one" }, srv, last: { command: "last" } });
    const result = removeMcpServer(doc, { name: "srv", expectedHash: entryHash(srv) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(serversOf(result.doc))).toEqual(["first", "last"]);
    expect(serversOf(doc)).toHaveProperty("srv");
  });

  it("refuses stale and not_found, and can remove an invalid hand-written row", () => {
    const doc = docWith({ srv: { command: "node" }, "bad name": { command: "x" } });
    expect(removeMcpServer(doc, { name: "srv", expectedHash: "nope" })).toMatchObject({
      ok: false,
      error: "stale",
    });
    expect(removeMcpServer(doc, { name: "absent", expectedHash: "nope" })).toMatchObject({
      ok: false,
      error: "not_found",
    });

    const invalidHash = entryHash({ command: "x" });
    const removed = removeMcpServer(doc, { name: "bad name", expectedHash: invalidHash });
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(serversOf(removed.doc)).toEqual({ srv: { command: "node" } });
  });
});

describe("importMcpServers", () => {
  it("adds new entries and replaces listed ones wholesale (no oauth/unknown keys kept)", () => {
    const existing = {
      command: "old",
      oauth: { clientId: "cid" },
      xUnknown: true,
    };
    const doc = docWith({ srv: existing }, { topUnknown: 1 });
    const result = importMcpServers(doc, {
      servers: {
        srv: { command: "new", args: ["--new"] },
        added: { url: "https://example.com/mcp" },
      },
      replace: { srv: entryHash(existing) },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(serversOf(result.doc)).toEqual({
      srv: { command: "new", args: ["--new"] },
      added: { url: "https://example.com/mcp" },
    });
    expect("xUnknown" in (serversOf(result.doc).srv as object)).toBe(false);
    expect("oauth" in (serversOf(result.doc).srv as object)).toBe(false);
    expect(result.doc.topUnknown).toBe(1);
  });

  it("refuses > 64 entries and > 256 KiB with too_large", () => {
    const tooMany: Record<string, unknown> = {};
    for (let i = 0; i <= MAX_IMPORT_ENTRIES; i++) tooMany[`s${i}`] = { command: "node" };
    expect(importMcpServers(docWith({}), { servers: tooMany, replace: {} })).toMatchObject({
      ok: false,
      error: "too_large",
    });

    const tooBig: Record<string, unknown> = {};
    for (let i = 0; i < MAX_IMPORT_ENTRIES; i++) {
      tooBig[`s${i}`] = {
        command: "node",
        description: "x".repeat(Math.ceil(MAX_IMPORT_BYTES / MAX_IMPORT_ENTRIES)),
      };
    }
    expect(importMcpServers(docWith({}), { servers: tooBig, replace: {} })).toMatchObject({
      ok: false,
      error: "too_large",
    });
  });

  it("refuses invalid names/entries and colliding import names, listing the names", () => {
    const invalid = importMcpServers(docWith({}), {
      servers: {
        "bad name": { command: "node" },
        broken: { command: "node", url: "https://example.com/mcp" },
        good: { command: "node" },
      },
      replace: {},
    });
    expect(invalid).toMatchObject({ ok: false, error: "invalid" });
    expect(invalid.ok === false && invalid.message).toContain("bad name");
    expect(invalid.ok === false && invalid.message).toContain("broken");
    expect(invalid.ok === false && invalid.message).not.toContain("good");

    const colliding = importMcpServers(docWith({}), {
      servers: { "a-b": { command: "node" }, a_b: { command: "node" } },
      replace: {},
    });
    expect(colliding).toMatchObject({ ok: false, error: "invalid" });
    expect(colliding.ok === false && colliding.message).toContain("a-b");
    expect(colliding.ok === false && colliding.message).toContain("a_b");
  });

  it("answers exists / stale and is all-or-nothing", () => {
    const existing = { command: "old" };
    const doc = docWith({ srv: existing });

    expect(
      importMcpServers(doc, {
        servers: { fresh: { command: "new" }, srv: { command: "new" } },
        replace: {},
      }),
    ).toMatchObject({ ok: false, error: "exists" });

    expect(
      importMcpServers(doc, {
        servers: { fresh: { command: "new" }, srv: { command: "new" } },
        replace: { srv: entryHash({ command: "different" }) },
      }),
    ).toMatchObject({ ok: false, error: "stale" });

    // Neither refusal touched the input document.
    expect(serversOf(doc)).toEqual({ srv: existing });
  });

  it("reports a -/_ collision even when one of the entries fails the mirror", () => {
    const result = importMcpServers(docWith({}), {
      servers: {
        "a-b": { command: "node" },
        a_b: { command: "node", url: "https://example.com/mcp" },
      },
      replace: {},
    });
    expect(result).toMatchObject({ ok: false, error: "invalid" });
    const message = result.ok === false ? (result.message ?? "") : "";
    expect(message).toContain("a-b");
    expect(message).toContain("a_b");
    expect(message).toContain("collides");
    expect(message).toContain('has both "command" and "url"');
  });

  it("refuses header values with CR, LF or NUL", () => {
    for (const value of ["a\rb", "a\nb", "a\0b"]) {
      expect(
        saveMcpServer(docWith({}), {
          name: "web",
          mode: "add",
          entry: { url: "https://example.com/mcp", headers: { "X-Test": value } },
        }),
      ).toMatchObject({ ok: false, error: "invalid" });
      expect(
        importMcpServers(docWith({}), {
          servers: { web: { url: "https://example.com/mcp", headers: { "X-Test": value } } },
          replace: {},
        }),
      ).toMatchObject({ ok: false, error: "invalid" });
    }
  });

  it("names every exists and stale conflict, not only the first", () => {
    const one = { command: "one" };
    const two = { command: "two" };
    const three = { command: "three" };
    const doc = docWith({ one, two, three });

    const exists = importMcpServers(doc, {
      servers: {
        one: { command: "new" },
        two: { command: "new" },
        three: { command: "new" },
      },
      replace: { three: entryHash({ command: "different" }) },
    });
    expect(exists).toMatchObject({ ok: false, error: "exists" });
    const existsMessage = exists.ok === false ? (exists.message ?? "") : "";
    expect(existsMessage).toContain('"one"');
    expect(existsMessage).toContain('"two"');
    expect(existsMessage).toContain('"three"');

    const stale = importMcpServers(doc, {
      servers: {
        one: { command: "new" },
        two: { command: "new" },
        three: { command: "new" },
      },
      replace: {
        one: entryHash({ command: "different" }),
        two: entryHash({ command: "different" }),
        three: entryHash(three),
      },
    });
    expect(stale).toMatchObject({ ok: false, error: "stale" });
    const staleMessage = stale.ok === false ? (stale.message ?? "") : "";
    expect(staleMessage).toContain('"one"');
    expect(staleMessage).toContain('"two"');
  });

  it("replaces a colliding name under the import's name", () => {
    const existing = { command: "old" };
    const doc = docWith({ "a-b": existing });
    const result = importMcpServers(doc, {
      servers: { a_b: { command: "new" } },
      replace: { "a-b": entryHash(existing) },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(serversOf(result.doc)).toEqual({ a_b: { command: "new" } });
  });
});

describe("setMcpOptions", () => {
  it("sets and removes autoEnableCodemode while keeping the rest", () => {
    const doc = docWith({ srv: { command: "node" } });
    const set = setMcpOptions(doc, true);
    expect(set.ok).toBe(true);
    if (set.ok) expect(set.doc).toEqual({ ...doc, autoEnableCodemode: true });

    const unset = setMcpOptions(set.ok ? set.doc : doc, null);
    expect(unset.ok).toBe(true);
    if (unset.ok) expect(unset.doc).toEqual(doc);
  });
});

describe("form saves preserve an omitted, compatible stored type (A)", () => {
  it.each(["stdio", "http", "streamable-http"])(
    "keeps stored type %s without changing secrets",
    (type) => {
      const transport =
        type === "stdio"
          ? { command: "node", env: { TOKEN: "stored-secret" } }
          : { url: "https://example.com/mcp", headers: { Authorization: "stored-secret" } };
      const stored = { ...transport, type };
      const result = saveMcpServer(docWith({ s: stored }), {
        name: "s",
        mode: "replace",
        expectedHash: entryHash(stored),
        entry: { ...transport, description: "edited" },
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(serversOf(result.doc).s).toEqual({ ...stored, description: "edited" });
    },
  );
  it.each([
    [{ command: "node" }, { command: "new" }],
    [{ url: "https://example.com/mcp" }, { url: "https://other.com/mcp" }],
    [{ type: "stdio", command: "node" }, { url: "https://example.com/mcp" }],
    [{ type: "http", url: "https://example.com/mcp" }, { command: "node" }],
    [{ type: "streamable-http", url: "https://example.com/mcp" }, { command: "node" }],
    [
      { type: "http", url: "https://example.com/mcp" },
      { type: "streamable-http", url: "https://example.com/mcp" },
    ],
  ])(
    "does not invent, retain incompatible, or override explicit types: %j => %j",
    (stored, entry) => {
      const result = saveMcpServer(docWith({ s: stored }), {
        name: "s",
        mode: "replace",
        expectedHash: entryHash(stored),
        entry,
      });
      expect(result.ok).toBe(true);
      if (result.ok) expect(serversOf(result.doc).s).toEqual(entry);
    },
  );
});
