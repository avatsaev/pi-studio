import { describe, expect, it } from "vitest";
import type { McpServerView, ProviderAuthInfo } from "@av-pi-studio/protocol";

import {
  addMcpArg,
  addMcpSecretRow,
  addMcpToolExposureRow,
  buildMcpSaveRequest,
  findMcpNameCollision,
  initialAddFields,
  initialEditFields,
  isMcpEditForm,
  mcpAuthProviderOptions,
  MCP_OAUTH_EDIT_NOTE,
  mcpSecretRowDisplay,
  mcpSecretRowKept,
  removeMcpArg,
  removeMcpSecretRow,
  removeMcpToolExposureRow,
  setMcpFormName,
  setMcpFormTransport,
  updateMcpArg,
  updateMcpSecretRow,
  updateMcpToolExposureRow,
  validateMcpForm,
  type McpSecretRow,
  type McpServerFormState,
  type McpToolExposureRow,
} from "./mcp-server-form.js";

function view(overrides: Partial<McpServerView> = {}): McpServerView {
  return {
    name: "local",
    entryHash: "abc123",
    transport: "stdio",
    valid: true,
    enabled: true,
    command: "npx",
    ...overrides,
  };
}

function addFields(overrides: Partial<McpServerFormState> = {}): McpServerFormState {
  return {
    ...initialAddFields(),
    name: "new-server",
    command: "npx",
    ...overrides,
  };
}

describe("edit form round-trip and secrets", () => {
  it("keeps an untouched set secret in keepSecrets and puts a retyped one in entry", () => {
    const fields = initialEditFields(
      view({
        env: {
          KEPT: { kind: "set" },
          RETYPED: { kind: "set" },
          REF: { kind: "reference", value: "Bearer ${TOKEN}" },
        },
      }),
    );
    expect(fields.env).toEqual([
      { key: "KEPT", value: "", stored: true },
      { key: "RETYPED", value: "", stored: true },
      { key: "REF", value: "Bearer ${TOKEN}", stored: false },
    ]);
    expect(mcpSecretRowDisplay(fields.env[0]!)).toBe("set");
    expect(mcpSecretRowDisplay(fields.env[2]!)).toBe("Bearer ${TOKEN}");
    expect(mcpSecretRowKept(fields.env[0]!)).toBe(true);

    fields.env[1]!.value = "retyped-secret";

    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      name: "local",
      mode: "replace",
      expectedHash: "abc123",
      keepSecrets: { env: ["KEPT"] },
      entry: {
        command: "npx",
        env: { RETYPED: "retyped-secret", REF: "Bearer ${TOKEN}" },
      },
    });
    expect(result.value.entry.env).not.toHaveProperty("KEPT");
  });

  it("does the same for HTTP headers and keeps auth.provider", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          KEPT: { kind: "set" },
          RETYPED: { kind: "set" },
          "X-Ref": { kind: "reference", value: "${KEY}" },
        },
        authProvider: "openai",
      }),
    );
    fields.headers[1]!.value = "new-value";

    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      name: "remote",
      mode: "replace",
      expectedHash: "abc123",
      keepSecrets: { headers: ["KEPT"] },
      entry: {
        url: "https://mcp.example.com/mcp",
        headers: { RETYPED: "new-value", "X-Ref": "${KEY}" },
        auth: { provider: "openai" },
      },
    });
  });

  it("sends a reference row as written and never asks to keep it", () => {
    const fields = initialEditFields(
      view({
        env: { TOKEN: { kind: "reference", value: "${GITHUB_TOKEN}" } },
      }),
    );
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry.env).toEqual({ TOKEN: "${GITHUB_TOKEN}" });
    expect(result.value.keepSecrets).toBeUndefined();
  });

  it("flags an oauth entry with the Paste JSON note and leaves oauth out of the entry", () => {
    const fields = initialEditFields(
      view({ transport: "http", url: "https://example.com/mcp", hasOAuthClient: true }),
    );
    expect(fields.hasOAuthClient).toBe(true);
    expect(fields.oauthEditNote).toBe(MCP_OAUTH_EDIT_NOTE);
    expect(MCP_OAUTH_EDIT_NOTE).toContain("edit via Paste JSON");

    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry).not.toHaveProperty("oauth");
  });

  it("keeps a disabled stored entry disabled on replace", () => {
    const fields = initialEditFields(view({ enabled: false, command: "npx" }));
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry.enabled).toBe(false);
  });

  it("does not add enabled to a new entry", () => {
    const result = buildMcpSaveRequest(addFields());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry).not.toHaveProperty("enabled");
  });
});

describe("form row edits", () => {
  it("edits, adds and removes argument rows verbatim", () => {
    let args = ["-y", "server.fs"];
    args = updateMcpArg(args, 1, "server.fs");
    expect(args).toEqual(["-y", "server.fs"]);
    args = updateMcpArg(args, 0, "--verbose");
    expect(args).toEqual(["--verbose", "server.fs"]);
    args = addMcpArg(args);
    expect(args).toEqual(["--verbose", "server.fs", ""]);
    args = removeMcpArg(args, 1);
    expect(args).toEqual(["--verbose", ""]);
  });

  it("edits, adds and removes secret rows, preserving the stored flag", () => {
    const rows: McpSecretRow[] = [{ key: "TOKEN", value: "", stored: true }];
    let next = updateMcpSecretRow(rows, 0, { key: "GITHUB_TOKEN" });
    expect(next).toEqual([{ key: "GITHUB_TOKEN", value: "", stored: true }]);
    next = addMcpSecretRow(next);
    expect(next).toEqual([
      { key: "GITHUB_TOKEN", value: "", stored: true },
      { key: "", value: "", stored: false },
    ]);
    next = updateMcpSecretRow(next, 1, { value: "literal" });
    expect(next[1]).toEqual({ key: "", value: "literal", stored: false });
    expect(removeMcpSecretRow(next, 0)).toEqual([{ key: "", value: "literal", stored: false }]);
  });

  it("edits, adds and removes toolExposure rows with the codemode default", () => {
    const rows: McpToolExposureRow[] = [];
    let next = addMcpToolExposureRow(rows);
    expect(next).toEqual([{ pattern: "", exposure: "codemode" }]);
    next = updateMcpToolExposureRow(next, 0, { pattern: "read_*", exposure: "direct" });
    expect(next).toEqual([{ pattern: "read_*", exposure: "direct" }]);
    next = addMcpToolExposureRow(next);
    expect(removeMcpToolExposureRow(next, 1)).toEqual([{ pattern: "read_*", exposure: "direct" }]);
  });
});

describe("mcpAuthProviderOptions (Advanced auth.provider, HTTP only)", () => {
  const providers: ProviderAuthInfo[] = [
    { id: "anthropic", name: "Anthropic", authTypes: [], configured: "unknown" },
    { id: "openai", name: "OpenAI", authTypes: [], configured: true },
  ];

  it("lists the daemon's providers by id after the empty default", () => {
    expect(mcpAuthProviderOptions(providers)).toEqual([
      { value: "", label: "None" },
      { value: "anthropic", label: "Anthropic" },
      { value: "openai", label: "OpenAI" },
    ]);
  });

  it("keeps a stored provider selectable when the list does not know it", () => {
    expect(mcpAuthProviderOptions(providers, "custom")).toEqual([
      { value: "", label: "None" },
      { value: "anthropic", label: "Anthropic" },
      { value: "openai", label: "OpenAI" },
      { value: "custom", label: "custom" },
    ]);
    expect(mcpAuthProviderOptions(providers, "openai")).toEqual([
      { value: "", label: "None" },
      { value: "anthropic", label: "Anthropic" },
      { value: "openai", label: "OpenAI" },
    ]);
  });

  it("degrades to the empty default without a provider list", () => {
    expect(mcpAuthProviderOptions(undefined)).toEqual([{ value: "", label: "None" }]);
  });
});

describe("name and transport fixed on edit (D22)", () => {
  it("ignores name and transport changes once editing", () => {
    const fields = initialEditFields(view({ name: "local", command: "npx" }));
    expect(isMcpEditForm(fields)).toBe(true);
    expect(setMcpFormName(fields, "renamed")).toBe(fields);
    expect(setMcpFormTransport(fields, "http")).toBe(fields);

    const tampered: McpServerFormState = {
      ...fields,
      name: "renamed",
      transport: "http",
      url: "https://example.com/mcp",
    };
    const result = buildMcpSaveRequest(tampered);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.name).toBe("local");
    expect(result.value.mode).toBe("replace");
    expect(result.value.entry).toEqual({ command: "npx" });
  });

  it("lets an add form change name and transport", () => {
    const fields = addFields();
    expect(isMcpEditForm(fields)).toBe(false);
    const named = setMcpFormName(fields, "other");
    expect(named.name).toBe("other");
    const http = setMcpFormTransport(named, "http");
    expect(http.transport).toBe("http");
  });
});

describe("add validation with the mirror and collision rule", () => {
  it("rejects a name colliding by -/_ with an existing server", () => {
    expect(findMcpNameCollision("a-b", [{ name: "a_b" }])).toBe("a_b");
    expect(findMcpNameCollision("a_b", ["plain", "a-b"])).toBe("a-b");
    expect(findMcpNameCollision("other", ["a_b"])).toBeUndefined();

    const errors = validateMcpForm(addFields({ name: "a-b" }), [{ name: "a_b" }]);
    expect(errors.name).toContain("a_b");
    expect(errors.name).toContain("collide");
    expect(buildMcpSaveRequest(addFields({ name: "a-b" }), [{ name: "a_b" }]).ok).toBe(false);
  });

  it("rejects an invalid name and an exact existing name on add", () => {
    expect(validateMcpForm(addFields({ name: "has space" })).name).toBeTruthy();
    expect(validateMcpForm(addFields({ name: "dup" }), [{ name: "dup" }]).name).toContain("dup");
  });

  it("does not apply the add collision check on edit", () => {
    const fields = initialEditFields(view({ name: "a_b", command: "npx" }));
    expect(validateMcpForm(fields, [{ name: "a-b" }])).toEqual({});
  });

  it("validates a missing command or URL with the mirror", () => {
    expect(validateMcpForm(addFields({ command: "" })).command).toBeTruthy();
    const http = addFields({ transport: "http", command: "", url: "" });
    expect(validateMcpForm(http).url).toBeTruthy();
  });

  it("validates URL, auth restrictions, timeout, protocol and exposure", () => {
    expect(
      validateMcpForm(addFields({ transport: "http", command: "", url: "ftp://x" })).url,
    ).toBeTruthy();

    const authOnRemoteHttp = validateMcpForm(
      addFields({
        transport: "http",
        command: "",
        url: "http://example.com/mcp",
        authProvider: "openai",
      }),
    );
    expect(authOnRemoteHttp.authProvider).toBeTruthy();

    const authOnLoopback = buildMcpSaveRequest(
      addFields({
        transport: "http",
        command: "",
        url: "http://localhost:3000/mcp",
        authProvider: "openai",
      }),
    );
    expect(authOnLoopback.ok).toBe(true);

    expect(validateMcpForm(addFields({ timeout: "0" })).timeout).toBeTruthy();
    expect(validateMcpForm(addFields({ timeout: "abc" })).timeout).toBe(
      "Timeout must be a positive number of seconds.",
    );
    expect(validateMcpForm(addFields({ protocol: "nope" })).protocol).toBeTruthy();
    expect(validateMcpForm(addFields({ exposure: "bogus" as never })).exposure).toBeTruthy();
    expect(
      validateMcpForm(addFields({ toolExposure: [{ pattern: "x*", exposure: "bogus" as never }] }))
        .toolExposure,
    ).toBeTruthy();
  });
});

describe("building the entry", () => {
  it("builds every stdio field", () => {
    const fields = addFields({
      name: " filesystem ",
      command: " npx ",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
      cwd: "/work",
      env: [
        { key: "TOKEN", value: "${GITHUB_TOKEN}", stored: false },
        { key: "LITERAL", value: "shh", stored: false },
        { key: "", value: "", stored: false },
      ],
      description: "Local tools",
      exposure: "direct",
      timeout: "30",
      protocol: "2026-07-28",
      toolExposure: [
        { pattern: "read_*", exposure: "codemode" },
        { pattern: "", exposure: "hidden" },
      ],
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      name: "filesystem",
      mode: "add",
      entry: {
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
        cwd: "/work",
        env: { TOKEN: "${GITHUB_TOKEN}", LITERAL: "shh" },
        description: "Local tools",
        exposure: "direct",
        timeout: 30,
        protocol: "2026-07-28",
        toolExposure: { "read_*": "codemode" },
      },
    });
  });

  it("builds every HTTP field", () => {
    const fields = addFields({
      transport: "http",
      command: "",
      url: " https://mcp.example.com/mcp ",
      headers: [{ key: "Authorization", value: "Bearer ${TOKEN}", stored: false }],
      description: "Remote tools",
      exposure: "deferred",
      timeout: "60.5",
      protocol: "auto",
      toolExposure: [{ pattern: "search_*", exposure: "direct" }],
      authProvider: "openai",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry).toEqual({
      url: "https://mcp.example.com/mcp",
      headers: { Authorization: "Bearer ${TOKEN}" },
      description: "Remote tools",
      exposure: "deferred",
      timeout: 60.5,
      protocol: "auto",
      toolExposure: { "search_*": "direct" },
      auth: { provider: "openai" },
    });
  });

  it("ignores auth.provider left over on a stdio form", () => {
    const result = buildMcpSaveRequest(addFields({ authProvider: "openai" }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.entry).toEqual({ command: "npx" });
  });

  it("reports a secret row with a value but no key", () => {
    const errors = validateMcpForm(
      addFields({ env: [{ key: "", value: "orphan", stored: false }] }),
    );
    expect(errors.env).toBeTruthy();
  });

  it("starts a blank add form with no exposure, timeout or advanced values", () => {
    const fields = initialAddFields("http");
    expect(fields.transport).toBe("http");
    expect(fields.exposure).toBe("");
    expect(fields.timeout).toBe("");
    expect(fields.protocol).toBe("");
    expect(fields.oauthEditNote).toBeNull();
  });
});
