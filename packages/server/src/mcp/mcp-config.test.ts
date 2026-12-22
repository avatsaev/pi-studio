import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createLimiter } from "../util/concurrency.js";
import {
  detectIndent,
  enabledStdioEntries,
  fingerprint,
  mutateMcpConfig,
  readMcpConfig,
  writeMcpConfigAtomic,
} from "./mcp-config.js";
import {
  entryHash,
  importMcpServers,
  patchMcpServer,
  removeMcpServer,
  saveMcpServer,
  setMcpOptions,
} from "./mcp-operations.js";

let dir: string;
let configPath: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mcp-config-"));
  configPath = join(dir, "agent", "mcp.json");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

describe("readMcpConfig", () => {
  it("reads a missing file as an empty document with default indent", async () => {
    const read = await readMcpConfig(configPath);
    expect(read).toEqual({
      ok: true,
      doc: { mcpServers: {} },
      indent: 2,
      missing: true,
    });
  });

  it("returns a config_unreadable refusal for damaged JSON and for non-object shapes", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });

    await writeFile(configPath, '{"mcpServers": {', "utf8");
    const damaged = await readMcpConfig(configPath);
    expect(damaged).toMatchObject({ ok: false, error: "config_unreadable" });
    expect(damaged.ok === false && damaged.message).toMatch(/JSON/i);

    for (const bad of ["[]", '"text"', "null", "42"]) {
      await writeFile(configPath, bad, "utf8");
      expect(await readMcpConfig(configPath)).toMatchObject({
        ok: false,
        error: "config_unreadable",
      });
    }

    for (const badServers of [
      '{"mcpServers": []}',
      '{"mcpServers": "x"}',
      '{"mcpServers": null}',
    ]) {
      await writeFile(configPath, badServers, "utf8");
      expect(await readMcpConfig(configPath)).toMatchObject({
        ok: false,
        error: "config_unreadable",
      });
    }
  });

  it("describes a syntax error by position only, never quoting a secret next to the fault", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const secret = "ghp_secretTokenValue0123";
    // An unquoted token: V8's message quotes the source around it.
    await writeFile(
      configPath,
      `{\n  "mcpServers": {\n    "a": { "command": "npx", "env": { "GITHUB_TOKEN": ${secret} } }\n  }\n}\n`,
      "utf8",
    );
    const unquoted = await readMcpConfig(configPath);
    expect(unquoted).toMatchObject({ ok: false, error: "config_unreadable" });
    const message = unquoted.ok === false ? unquoted.message : "";
    expect(message).toBe("invalid JSON");
    expect(message).not.toContain(secret);

    // A single-quoted secret is quoted back in full by V8.
    await writeFile(configPath, `{"mcpServers": {"a": {"env": {"H_TOKEN": '${secret}'}}}}`, "utf8");
    const singleQuoted = await readMcpConfig(configPath);
    expect(singleQuoted.ok === false && singleQuoted.message).not.toContain(secret);

    // A message that carries a position keeps line and column.
    await writeFile(configPath, '{\n  "mcpServers": {\n    "a" {}\n  }\n}\n', "utf8");
    const positioned = await readMcpConfig(configPath);
    expect(positioned.ok === false && positioned.message).toBe("invalid JSON at line 3, column 9");
  });

  it("reads and writes a file that starts with a UTF-8 byte-order mark, as Pi does", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const doc = { mcpServers: { local: { command: "node", args: ["server.js"] } } };
    await writeFile(configPath, `\uFEFF${JSON.stringify(doc, null, 2)}\n`, "utf8");

    const read = await readMcpConfig(configPath);
    expect(read).toMatchObject({ ok: true, doc, indent: 2, missing: false });

    // A patch on the BOM file lands (the file was readable) and keeps its content.
    const patched = await mutateMcpConfig(configPath, createLimiter(1), (current) =>
      patchMcpServer(current, {
        name: "local",
        expectedHash: entryHash(doc.mcpServers.local),
        enabled: false,
      }),
    );
    expect(patched.ok).toBe(true);
    expect(await readJson(configPath)).toEqual({
      mcpServers: { local: { command: "node", args: ["server.js"], enabled: false } },
    });
    expect(await enabledStdioEntries(configPath)).toEqual([]);
  });

  it("detects the file's indentation and defaults to 2 for minified JSON", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const doc = { mcpServers: { a: { command: "node" } } };

    await writeFile(configPath, JSON.stringify(doc, null, 4), "utf8");
    expect(await readMcpConfig(configPath)).toMatchObject({ ok: true, indent: 4 });

    await writeFile(configPath, JSON.stringify(doc, null, "\t"), "utf8");
    expect(await readMcpConfig(configPath)).toMatchObject({ ok: true, indent: "\t" });

    await writeFile(configPath, JSON.stringify(doc), "utf8");
    expect(await readMcpConfig(configPath)).toMatchObject({ ok: true, indent: 2 });

    expect(detectIndent("{}")).toBeUndefined();
    expect(detectIndent('{\n    "a": 1\n}')).toBe(4);
    expect(detectIndent('{\n\t"a": 1\n}')).toBe("\t");
  });
});

describe("mutateMcpConfig", () => {
  it("creates the directory and a 0600 file on the first write", async () => {
    const lock = createLimiter(1);
    const result = await mutateMcpConfig(configPath, lock, (doc) =>
      saveMcpServer(doc, {
        name: "fs",
        mode: "add",
        entry: { command: "npx", args: ["-y", "server-fs", "."], env: { KEY: "secret" } },
      }),
    );
    expect(result.ok).toBe(true);
    const info = await stat(configPath);
    expect(info.mode & 0o777).toBe(0o600);
    const text = await readFile(configPath, "utf8");
    expect(text.endsWith("\n")).toBe(true);
    expect(JSON.parse(text)).toEqual({
      mcpServers: {
        fs: { command: "npx", args: ["-y", "server-fs", "."], env: { KEY: "secret" } },
      },
    });
  });

  it("keeps $schema, unknown top-level keys, other entries and key order on save", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const text = `{
    "$schema": "https://example.com/mcp.schema.json",
    "zeta": { "keep": true },
    "mcpServers": {
        "first": { "command": "one", "xUnknown": 1 },
        "target": { "command": "old", "env": { "A": "keep" } },
        "last": { "url": "https://example.com/mcp" }
    },
    "alpha": 2
}
`;
    await writeFile(configPath, text, "utf8");
    const lock = createLimiter(1);
    const before = await readMcpConfig(configPath);
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const target = before.doc.mcpServers as Record<string, unknown>;

    const result = await mutateMcpConfig(configPath, lock, (doc) =>
      saveMcpServer(doc, {
        name: "target",
        mode: "replace",
        entry: { command: "new", env: { A: "${A}" } },
        expectedHash: entryHash(target.target),
      }),
    );
    expect(result.ok).toBe(true);

    const written = await readFile(configPath, "utf8");
    // Indentation kept (4 spaces) and top-level / mcpServers key order preserved.
    expect(written).toContain('\n    "$schema"');
    expect(written.indexOf('"$schema"')).toBeLessThan(written.indexOf('"zeta"'));
    expect(written.indexOf('"zeta"')).toBeLessThan(written.indexOf('"mcpServers"'));
    expect(written.indexOf('"mcpServers"')).toBeLessThan(written.indexOf('"alpha"'));
    expect(written.indexOf('"first"')).toBeLessThan(written.indexOf('"target"'));
    expect(written.indexOf('"target"')).toBeLessThan(written.indexOf('"last"'));

    const parsed = (await readJson(configPath)) as Record<string, unknown>;
    expect(parsed.$schema).toBe("https://example.com/mcp.schema.json");
    expect(parsed.zeta).toEqual({ keep: true });
    expect(parsed.alpha).toBe(2);
    const servers = parsed.mcpServers as Record<string, unknown>;
    expect(servers.first).toEqual({ command: "one", xUnknown: 1 });
    expect(servers.last).toEqual({ url: "https://example.com/mcp" });
    expect(servers.target).toEqual({ command: "new", env: { A: "${A}" } });
  });

  it("never writes a damaged file: config_unreadable and bytes unchanged after every op", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const damaged = '{"mcpServers": {"a": {"command": "x"}},';
    await writeFile(configPath, damaged, "utf8");
    const lock = createLimiter(1);
    const before = await readFile(configPath);

    const operations = [
      (doc: Record<string, unknown>) =>
        saveMcpServer(doc, { name: "new", mode: "add", entry: { command: "node" } }),
      (doc: Record<string, unknown>) =>
        patchMcpServer(doc, { name: "a", expectedHash: "x", enabled: false }),
      (doc: Record<string, unknown>) => removeMcpServer(doc, { name: "a", expectedHash: "x" }),
      (doc: Record<string, unknown>) =>
        importMcpServers(doc, { servers: { b: { command: "node" } }, replace: {} }),
      (doc: Record<string, unknown>) => setMcpOptions(doc, true),
    ];
    for (const op of operations) {
      const result = await mutateMcpConfig(configPath, lock, op);
      expect(result).toMatchObject({ ok: false, error: "config_unreadable" });
      expect(await readFile(configPath)).toEqual(before);
    }

    // A valid-JSON but non-object root is damaged too.
    const nonObject = Buffer.from("[]\n");
    await writeFile(configPath, nonObject);
    const result = await mutateMcpConfig(configPath, lock, operations[0]!);
    expect(result).toMatchObject({ ok: false, error: "config_unreadable" });
    expect(await readFile(configPath)).toEqual(nonObject);
  });

  it("leaves the file untouched when the operation refuses", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const original = '{\n  "mcpServers": {\n    "a-b": { "command": "node" }\n  }\n}\n';
    await writeFile(configPath, original, "utf8");
    const lock = createLimiter(1);
    const result = await mutateMcpConfig(configPath, lock, (doc) =>
      saveMcpServer(doc, { name: "a_b", mode: "add", entry: { command: "node" } }),
    );
    expect(result).toMatchObject({ ok: false, error: "exists" });
    expect(await readFile(configPath, "utf8")).toBe(original);
  });

  it("serializes writes under the injected lock and lands two concurrent mutations", async () => {
    const lock = createLimiter(1);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held = lock(() => gate);
    await vi.waitFor(() => expect(lock.activeCount).toBe(1));

    let ranWhileHeld = false;
    const first = mutateMcpConfig(configPath, lock, (doc) => {
      ranWhileHeld = true;
      return saveMcpServer(doc, { name: "one", mode: "add", entry: { command: "one" } });
    });
    const second = mutateMcpConfig(configPath, lock, (doc) =>
      saveMcpServer(doc, { name: "two", mode: "add", entry: { command: "two" } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ranWhileHeld).toBe(false);
    await vi.waitFor(() => expect(lock.pendingCount).toBe(2));

    release();
    await held;
    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(ranWhileHeld).toBe(true);

    const parsed = (await readJson(configPath)) as { mcpServers: Record<string, unknown> };
    expect(Object.keys(parsed.mcpServers).toSorted()).toEqual(["one", "two"]);
  });

  it("still writes when the directory is recreated after being removed", async () => {
    const lock = createLimiter(1);
    const first = await mutateMcpConfig(configPath, lock, (doc) => setMcpOptions(doc, true));
    expect(first.ok).toBe(true);
    await rm(join(dir, "agent"), { recursive: true, force: true });
    const second = await mutateMcpConfig(configPath, lock, (doc) => setMcpOptions(doc, false));
    expect(second.ok).toBe(true);
    expect(await readJson(configPath)).toEqual({ mcpServers: {}, autoEnableCodemode: false });
  });
});

describe("writeMcpConfigAtomic", () => {
  it("creates a 0600 file and leaves no temp file behind", async () => {
    await writeMcpConfigAtomic(configPath, { mcpServers: {} }, 2);
    const info = await stat(configPath);
    expect(info.mode & 0o777).toBe(0o600);
    expect(await readFile(configPath, "utf8")).toBe('{\n  "mcpServers": {}\n}\n');
    expect(await readdir(join(dir, "agent"))).toEqual(["mcp.json"]);
  });

  it("writes through a symlinked mcp.json so the link survives and its target is updated", async () => {
    const dotfiles = join(dir, "dotfiles");
    await mkdir(dotfiles, { recursive: true });
    const target = join(dotfiles, "mcp.json");
    await writeFile(target, '{"mcpServers":{}}\n', "utf8");
    await mkdir(join(dir, "agent"), { recursive: true });
    await symlink(target, configPath);

    const result = await mutateMcpConfig(configPath, createLimiter(1), (doc) =>
      saveMcpServer(doc, { name: "local", mode: "add", entry: { command: "node" } }),
    );
    expect(result.ok).toBe(true);

    expect((await lstat(configPath)).isSymbolicLink()).toBe(true);
    expect(await readlink(configPath)).toBe(target);
    expect(await readJson(target)).toEqual({
      mcpServers: { local: { command: "node" } },
    });
    expect(await readFile(configPath, "utf8")).toContain('"local"');
    expect(await readdir(join(dir, "agent"))).toEqual(["mcp.json"]);
    expect(await readdir(dotfiles)).toEqual(["mcp.json"]);
  });

  it("follows a dangling symlink, creating its target and keeping the link", async () => {
    const dotfiles = join(dir, "dotfiles");
    const target = join(dotfiles, "mcp.json");
    await mkdir(join(dir, "agent"), { recursive: true });
    await symlink(target, configPath);

    await writeMcpConfigAtomic(configPath, { mcpServers: {} }, 2);

    expect((await lstat(configPath)).isSymbolicLink()).toBe(true);
    expect(await readFile(target, "utf8")).toBe('{\n  "mcpServers": {}\n}\n');
  });
});

describe("fingerprint and enabledStdioEntries", () => {
  it("is 'missing' for an absent file and ino:mtimeMs:size otherwise", async () => {
    expect(await fingerprint(configPath)).toBe("missing");
    await writeMcpConfigAtomic(configPath, { mcpServers: {} });
    const fp = await fingerprint(configPath);
    expect(fp).toMatch(/^\d+:\d+(\.\d+)?:\d+$/);
    const info = await stat(configPath);
    expect(fp).toBe(`${info.ino}:${info.mtimeMs}:${info.size}`);
  });

  it("returns only enabled, valid stdio entries and caches by fingerprint", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    await writeFile(
      configPath,
      JSON.stringify({
        mcpServers: {
          fs: { command: "npx", args: ["-y", "fs"], env: { A: "1" } },
          off: { command: "node", args: ["x"], enabled: false },
          web: { url: "https://example.com/mcp" },
          broken: { command: "x", url: "https://example.com/mcp" },
          "bad name": { command: "x" },
          bare: { command: "uvx" },
        },
      }),
      "utf8",
    );
    const first = await enabledStdioEntries(configPath);
    expect(first).toEqual([
      { name: "fs", command: "npx", args: ["-y", "fs"] },
      { name: "bare", command: "uvx", args: [] },
    ]);
    // Same fingerprint → the cached array is returned.
    expect(await enabledStdioEntries(configPath)).toBe(first);

    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { other: { command: "node", args: ["server.js"] } } }),
      "utf8",
    );
    const second = await enabledStdioEntries(configPath);
    expect(second).not.toBe(first);
    expect(second).toEqual([{ name: "other", command: "node", args: ["server.js"] }]);
  });

  it("returns no entries for a missing or damaged file", async () => {
    expect(await enabledStdioEntries(configPath)).toEqual([]);
    await mkdir(join(dir, "agent"), { recursive: true });
    await writeFile(configPath, "{nope", "utf8");
    expect(await enabledStdioEntries(configPath)).toEqual([]);
  });
});
