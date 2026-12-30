import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mcpServerViewSchema } from "@av-pi-studio/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readMcpConfig } from "./mcp-config.js";
import { builtinDisabled, entryHash, secretView, serverView, view } from "./mcp-view.js";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mcp-view-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("secretView", () => {
  it("shows exact ${NAME}, `Word ${NAME}` and !command values as references", () => {
    for (const value of [
      "${TOKEN}",
      "${API_KEY_2}",
      "Bearer ${DOCS_TOKEN}",
      "Token ${X}",
      "!op read op://vault/token",
      "!secret-tool lookup service x",
      "!",
    ]) {
      expect(secretView(value)).toEqual({ kind: "reference", value });
    }
  });

  it("shows every other value as set, never the value itself", () => {
    for (const value of [
      "sk-live-12345",
      "Bearer sk-live-12345",
      "two words ${TOKEN}",
      "${TOKEN} extra",
      "${TOKEN}${OTHER}",
      "$TOKEN",
      "prefix!command",
      "${1BAD}",
      "${}",
      "",
      123,
      null,
    ]) {
      expect(secretView(value)).toEqual({ kind: "set" });
    }
  });
});

describe("view", () => {
  it("maps a valid stdio entry with all its fields", async () => {
    const raw = {
      command: "npx",
      args: ["-y", "server-fs", "."],
      cwd: "/work",
      env: { TOKEN: "${TOKEN}", API_KEY: "sk-live-secret" },
      description: "Local files",
      exposure: "codemode-deferred",
      toolExposure: { read_file: "direct" },
      timeout: 30,
      protocol: "auto",
      enabled: false,
    };
    const doc = { mcpServers: { fs: raw } };
    const views = view(doc);
    expect(views).toHaveLength(1);
    const [fs] = views;
    expect(fs).toEqual({
      name: "fs",
      entryHash: entryHash(raw),
      transport: "stdio",
      valid: true,
      enabled: false,
      exposure: "codemode-deferred",
      toolExposure: { read_file: "direct" },
      description: "Local files",
      timeout: 30,
      protocol: "auto",
      command: "npx",
      args: ["-y", "server-fs", "."],
      cwd: "/work",
      env: { TOKEN: { kind: "reference", value: "${TOKEN}" }, API_KEY: { kind: "set" } },
    });
    expect(mcpServerViewSchema.parse(fs)).toEqual(fs);
  });

  it("maps a valid HTTP entry with authProvider and hasOAuthClient, no oauth values", () => {
    const raw = {
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer ${DOCS_TOKEN}" },
      auth: { provider: "github" },
      oauth: { clientId: "the-client-id", clientSecret: "the-client-secret" },
    };
    const [http] = view({ mcpServers: { docs: raw } });
    expect(http).toEqual({
      name: "docs",
      entryHash: entryHash(raw),
      transport: "http",
      valid: true,
      enabled: true,
      url: "https://example.com/mcp",
      headers: { Authorization: { kind: "reference", value: "Bearer ${DOCS_TOKEN}" } },
      authProvider: "github",
      hasOAuthClient: true,
    });
    const serialized = JSON.stringify(http);
    expect(serialized).not.toContain("the-client-id");
    expect(serialized).not.toContain("the-client-secret");
  });

  it("never leaks any env/header secret or oauth value in serialized views", async () => {
    const secrets = [
      "sk-env-secret-value",
      "raw-header-secret-value",
      "oauth-client-id-value",
      "oauth-client-secret-value",
      "oauth-access-token-value",
      "oauth-refresh-token-value",
      "unknown-entry-secret-value",
    ];
    const doc = {
      mcpServers: {
        stdio: {
          command: "node",
          env: {
            API_KEY: secrets[0],
            TOKEN: "${TOKEN}",
            CMD: "!vault-read token",
          },
          xSecretField: secrets[6],
        },
        http: {
          url: "https://example.com/mcp",
          headers: {
            Authorization: secrets[1],
            "X-Ref": "Word ${WORD}",
          },
          oauth: {
            clientId: secrets[2],
            clientSecret: secrets[3],
            accessToken: secrets[4],
            refreshToken: secrets[5],
          },
        },
      },
    };
    const views = view(doc);
    const serialized = JSON.stringify(views);
    for (const secret of secrets) expect(serialized).not.toContain(secret);

    // References are still shown as written.
    expect(serialized).toContain("${TOKEN}");
    expect(serialized).toContain("!vault-read token");
    expect(serialized).toContain("Word ${WORD}");
    expect(views[1]?.hasOAuthClient).toBe(true);
    for (const item of views) expect(mcpServerViewSchema.parse(item)).toEqual(item);
  });

  it("lists invalid entries (valid:false, invalidReason) without breaking the wire shape", async () => {
    const doc = {
      mcpServers: {
        both: { command: "node", url: "https://example.com/mcp" },
        neither: { description: "x" },
        "bad name": { command: "node" },
        malformed: { command: "node", args: [1, 2], exposure: "bogus", timeout: "soon", env: [] },
        scalar: 42,
        sse: { url: "https://example.com/sse", type: "sse" },
      },
    };
    const views = view(doc);
    expect(views.map((row) => row.name)).toEqual([
      "both",
      "neither",
      "bad name",
      "malformed",
      "scalar",
      "sse",
    ]);
    for (const row of views) {
      expect(row.valid).toBe(false);
      expect(row.invalidReason).toBeTruthy();
      expect(row.enabled).toBe(true);
      expect(mcpServerViewSchema.parse(row)).toEqual(row);
    }
    const byName = Object.fromEntries(views.map((row) => [row.name, row]));
    expect(byName.both?.transport).toBe("stdio");
    expect(byName.neither?.transport).toBe("stdio");
    expect(byName.malformed?.transport).toBe("stdio");
    expect(byName.sse?.transport).toBe("http");
    // A malformed field is omitted rather than copied into the wire view.
    expect(byName.malformed?.args).toBeUndefined();
    expect(byName.malformed?.exposure).toBeUndefined();
    expect(byName.malformed?.timeout).toBeUndefined();
    expect(byName.malformed?.env).toBeUndefined();
  });

  it("returns an empty list for a document without mcpServers", () => {
    expect(view({})).toEqual([]);
  });

  it("uses the same entryHash as the operations module", () => {
    const entry = { command: "node", args: ["a"] };
    expect(serverView("s", entry).entryHash).toBe(entryHash(entry));
  });
});

describe("builtinDisabled", () => {
  it("is true only when settings.json lists -builtin:mcp in extensions", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const settings = join(dir, "agent", "settings.json");

    expect(await builtinDisabled(join(dir, "agent"))).toBe(false);

    await writeFile(settings, JSON.stringify({ extensions: ["-builtin:mcp"] }), "utf8");
    expect(await builtinDisabled(join(dir, "agent"))).toBe(true);

    await writeFile(
      settings,
      JSON.stringify({ extensions: ["some-other", "-builtin:todos"] }),
      "utf8",
    );
    expect(await builtinDisabled(join(dir, "agent"))).toBe(false);

    await writeFile(settings, JSON.stringify({ extensions: "-builtin:mcp" }), "utf8");
    expect(await builtinDisabled(join(dir, "agent"))).toBe(false);

    await writeFile(settings, "{not json", "utf8");
    expect(await builtinDisabled(join(dir, "agent"))).toBe(false);
  });
});

describe("view with a parsed file", () => {
  it("views a file read through readMcpConfig", async () => {
    await mkdir(join(dir, "agent"), { recursive: true });
    const configPath = join(dir, "agent", "mcp.json");
    await writeFile(
      configPath,
      JSON.stringify({ mcpServers: { srv: { url: "https://example.com/mcp" } } }),
      "utf8",
    );
    const read = await readMcpConfig(configPath);
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(view(read.doc)).toMatchObject([
      { name: "srv", transport: "http", valid: true, url: "https://example.com/mcp" },
    ]);
  });
});
