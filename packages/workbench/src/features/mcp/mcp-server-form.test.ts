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
  mcpFormHiddenErrors,
  MCP_OAUTH_EDIT_NOTE,
  mcpSecretRowDisplay,
  mcpSecretRowKept,
  mcpSecretRowPlaceholder,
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
      { key: "KEPT", value: "", stored: true, originalKey: "KEPT" },
      { key: "RETYPED", value: "", stored: true, originalKey: "RETYPED" },
      {
        key: "REF",
        value: "Bearer ${TOKEN}",
        stored: false,
        fromStored: true,
        originalKey: "REF",
      },
    ]);
    expect(mcpSecretRowDisplay(fields.env[0]!)).toBe("");
    expect(mcpSecretRowPlaceholder(fields.env[0]!)).toContain("set");
    expect(mcpSecretRowPlaceholder(fields.env[0]!)).not.toContain("setter");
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

describe("stored secret fields (finding 1 and 9)", () => {
  it("leaves an untouched stored secret's input empty, so typing replaces it exactly", () => {
    const fields = initialEditFields(
      view({
        env: { TOKEN: { kind: "set" } },
      }),
    );
    const row = fields.env[0]!;
    // The input carries this value: an untouched stored secret is never the field's text.
    const fieldValue = mcpSecretRowDisplay(row);
    expect(fieldValue).toBe("");
    expect(mcpSecretRowPlaceholder(row)).toContain("set");
    // Typing into the field appends to what the input carried.
    const typed = `${fieldValue}sk-live-typed`;
    fields.env = updateMcpSecretRow(fields.env, 0, { value: typed });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.env).toEqual({ TOKEN: "sk-live-typed" });
  });

  it("saves exactly what was typed into an untouched header secret", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    const fieldValue = mcpSecretRowDisplay(fields.headers[0]!);
    expect(fieldValue).toBe("");
    fields.headers = updateMcpSecretRow(fields.headers, 0, {
      value: `${fieldValue}Bearer typed-token`,
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ Authorization: "Bearer typed-token" });
  });

  it("keeps an untouched stored secret in keepSecrets", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ env: ["TOKEN"] });
    expect(result.value.entry.env).toBeUndefined();
  });

  it("a new row naming a kept secret replaces the stored value instead of keeping it", () => {
    const fields = initialEditFields(view({ env: { KEPT: { kind: "set" } } }));
    fields.env = addMcpSecretRow(fields.env);
    fields.env = updateMcpSecretRow(fields.env, 1, { key: "KEPT", value: "fresh-value" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.env).toEqual({ KEPT: "fresh-value" });
  });

  it("an edited stored reference replaces only its own key (review A)", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          "X-Key": { kind: "set" },
          "x-key": { kind: "reference", value: "${A}" },
        },
      }),
    );
    const refIndex = fields.headers.findIndex((row) => row.key === "x-key");
    fields.headers = updateMcpSecretRow(fields.headers, refIndex, { value: "${B}" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ headers: ["X-Key"] });
    expect(result.value.entry.headers).toEqual({ "x-key": "${B}" });
  });

  it("an edited stored hidden row keeps another stored key differing in case (review A)", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          "X-Key": { kind: "set" },
          "x-key": { kind: "reference", value: "${A}" },
        },
      }),
    );
    const hiddenIndex = fields.headers.findIndex((row) => row.key === "X-Key");
    fields.headers = updateMcpSecretRow(fields.headers, hiddenIndex, { value: "sk-typed" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ "X-Key": "sk-typed", "x-key": "${A}" });
  });

  it("does the same for headers", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 1, {
      key: "Authorization",
      value: "Bearer fresh",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ Authorization: "Bearer fresh" });
  });

  it("ignores an empty duplicate row so a stored secret is never erased", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = addMcpSecretRow(fields.env);
    fields.env = updateMcpSecretRow(fields.env, 1, { key: "TOKEN", value: "" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ env: ["TOKEN"] });
    expect(result.value.entry.env).toBeUndefined();
  });

  it("an empty duplicate row does not erase a value typed on the stored row", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = updateMcpSecretRow(fields.env, 0, { value: "typed-secret" });
    fields.env = addMcpSecretRow(fields.env);
    fields.env = updateMcpSecretRow(fields.env, 1, { key: "TOKEN", value: "" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.env).toEqual({ TOKEN: "typed-secret" });
  });

  it("a header differing only in case replaces the kept stored header", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 1, {
      key: "authorization",
      value: "Bearer new",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ authorization: "Bearer new" });
    expect(JSON.stringify(result.value.entry.headers)).not.toContain("Authorization");
  });

  it("keeps every untouched stored header, even when two differ only in case (review A)", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          Cookie: { kind: "set" },
          cookie: { kind: "set" },
        },
        description: "old",
      }),
    );
    fields.description = "new description";
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ headers: ["Cookie", "cookie"] });
    expect(result.value.entry.headers).toBeUndefined();
    expect(result.value.entry.description).toBe("new description");
  });

  it("keeps an untouched stored reference and a hidden key differing only in case (review A)", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          "x-key": { kind: "reference", value: "${A}" },
          "X-Key": { kind: "set" },
        },
      }),
    );
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ headers: ["X-Key"] });
    expect(result.value.entry.headers).toEqual({ "x-key": "${A}" });
  });

  it("reports two typed headers whose names differ only in case instead of dropping one (review A)", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
      }),
    );
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 0, { key: "X-A", value: "one" });
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 1, { key: "x-a", value: "two" });
    const errors = validateMcpForm(fields);
    expect(errors.headers).toContain("Duplicate HTTP header name");
    expect(errors.headers).toContain("X-A");
    expect(errors.headers).toContain("x-a");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("a typed header differing only in case displaces an untouched stored reference too", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          "x-key": { kind: "reference", value: "${A}" },
          "X-Key": { kind: "set" },
        },
      }),
    );
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 2, {
      key: "X-KEY",
      value: "sk-new",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.headers).toEqual({ "X-KEY": "sk-new" });
  });

  it("an empty header duplicate differing only in case keeps the stored secret", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 1, {
      key: "authorization",
      value: "",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ headers: ["Authorization"] });
    expect(result.value.entry.headers).toBeUndefined();
  });

  it("a whitespace-empty duplicate row also leaves the stored secret kept", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = addMcpSecretRow(fields.env);
    fields.env = updateMcpSecretRow(fields.env, 1, { key: " TOKEN ", value: "" });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toEqual({ env: ["TOKEN"] });
    expect(result.value.entry.env).toBeUndefined();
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

describe("validation only covers the visible transport (finding 13)", () => {
  it("ignores invalid secret rows of the transport the form is not using", () => {
    const stdio = addFields({ headers: [{ key: "", value: "orphan", stored: false }] });
    expect(validateMcpForm(stdio)).toEqual({});
    expect(buildMcpSaveRequest(stdio).ok).toBe(true);

    const http = addFields({
      transport: "http",
      command: "",
      url: "https://mcp.example.com/mcp",
      env: [{ key: "", value: "orphan", stored: false }],
    });
    expect(validateMcpForm(http)).toEqual({});
    expect(buildMcpSaveRequest(http).ok).toBe(true);
  });
});

describe("hidden validation reasons (finding 13)", () => {
  it("lists Advanced errors while Advanced is collapsed, and none once it is open", () => {
    const errors = validateMcpForm(addFields({ timeout: "abc" }));
    expect(errors.timeout).toBeTruthy();
    expect(mcpFormHiddenErrors(errors, { advancedOpen: false, transport: "stdio" })).toContain(
      errors.timeout,
    );
    expect(mcpFormHiddenErrors(errors, { advancedOpen: true, transport: "stdio" })).toEqual([]);
  });

  it("lists an HTTP Advanced auth error while collapsed and a leftover transport error", () => {
    const authErrors = validateMcpForm(
      addFields({
        transport: "http",
        command: "",
        url: "http://example.com/mcp",
        authProvider: "openai",
      }),
    );
    expect(authErrors.authProvider).toBeTruthy();
    expect(mcpFormHiddenErrors(authErrors, { advancedOpen: false, transport: "http" })).toContain(
      authErrors.authProvider,
    );
    expect(
      mcpFormHiddenErrors({ env: "orphan row" }, { advancedOpen: true, transport: "http" }),
    ).toEqual(["orphan row"]);
  });
});

describe("secret name validation (review B)", () => {
  it("rejects renaming a kept secret row onto another kept secret's name", () => {
    const fields = initialEditFields(
      view({ env: { TOKEN: { kind: "set" }, OTHER: { kind: "set" } } }),
    );
    fields.env = updateMcpSecretRow(fields.env, 0, { key: "OTHER" });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Duplicate name");
    expect(errors.env).toContain("OTHER");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects two new env rows with the same name", () => {
    const fields = addFields({
      env: [
        { key: "DUP", value: "one", stored: false },
        { key: "DUP", value: "two", stored: false },
      ],
    });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Duplicate name");
    expect(errors.env).toContain("DUP");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects an env variable named __proto__ visibly", () => {
    const fields = addFields({
      env: [{ key: "__proto__", value: "value", stored: false }],
    });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("__proto__");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects a header named __proto__ visibly", () => {
    const fields = addFields({
      transport: "http",
      command: "",
      url: "https://mcp.example.com/mcp",
      headers: [{ key: "__proto__", value: "value", stored: false }],
    });
    const errors = validateMcpForm(fields);
    expect(errors.headers).toContain("__proto__");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects removing a stored secret then renaming another onto its name", () => {
    const fields = initialEditFields(
      view({ env: { TOKEN: { kind: "set" }, OTHER: { kind: "set" } } }),
    );
    // Remove OTHER (index 1), then rename TOKEN to OTHER with no typed value.
    fields.env = removeMcpSecretRow(fields.env, 1);
    fields.env = updateMcpSecretRow(fields.env, 0, { key: "OTHER" });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Type the value");
    expect(errors.env).toContain("rename");
    expect(errors.env).toContain("TOKEN");
    expect(errors.env).toContain("OTHER");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects the same remove-then-rename for stored headers", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: {
          Authorization: { kind: "set" },
          "X-Old": { kind: "set" },
        },
      }),
    );
    fields.headers = removeMcpSecretRow(fields.headers, 1);
    fields.headers = updateMcpSecretRow(fields.headers, 0, { key: "X-Old" });
    const errors = validateMcpForm(fields);
    expect(errors.headers).toContain("Type the value");
    expect(errors.headers).toContain("Authorization");
    expect(errors.headers).toContain("X-Old");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects swapping the names of two kept secrets", () => {
    const fields = initialEditFields(
      view({ env: { TOKEN: { kind: "set" }, OTHER: { kind: "set" } } }),
    );
    fields.env = updateMcpSecretRow(fields.env, 0, { key: "OTHER" });
    fields.env = updateMcpSecretRow(fields.env, 1, { key: "TOKEN" });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Type the value");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects renaming a kept secret to a new name with no typed value", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = updateMcpSecretRow(fields.env, 0, { key: "NEWNAME" });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Type the value");
    expect(errors.env).toContain("NEWNAME");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("allows renaming a kept secret when a new value is typed", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = updateMcpSecretRow(fields.env, 0, {
      key: "NEWNAME",
      value: "new-secret",
    });
    const result = buildMcpSaveRequest(fields);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.keepSecrets).toBeUndefined();
    expect(result.value.entry.env).toEqual({ NEWNAME: "new-secret" });
  });

  it("rejects a header rename that collides case-insensitively with another stored header", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { "X-A": { kind: "set" }, "X-B": { kind: "set" } },
      }),
    );
    fields.headers = updateMcpSecretRow(fields.headers, 0, {
      key: "x-b",
      value: "typed",
    });
    const errors = validateMcpForm(fields);
    expect(errors.headers).toContain("Duplicate HTTP header name");
    expect(errors.headers).toContain("x-b");
    expect(errors.headers).toContain("X-B");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects a typed stored header plus an added row of the same header name", () => {
    const fields = initialEditFields(
      view({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: { Authorization: { kind: "set" } },
      }),
    );
    fields.headers = updateMcpSecretRow(fields.headers, 0, { value: "Bearer stored" });
    fields.headers = addMcpSecretRow(fields.headers);
    fields.headers = updateMcpSecretRow(fields.headers, 1, {
      key: "authorization",
      value: "Bearer added",
    });
    const errors = validateMcpForm(fields);
    expect(errors.headers).toContain("Duplicate HTTP header name");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });

  it("rejects a typed stored env var plus an added env row of the same name", () => {
    const fields = initialEditFields(view({ env: { TOKEN: { kind: "set" } } }));
    fields.env = updateMcpSecretRow(fields.env, 0, { value: "stored" });
    fields.env = addMcpSecretRow(fields.env);
    fields.env = updateMcpSecretRow(fields.env, 1, { key: "TOKEN", value: "added" });
    const errors = validateMcpForm(fields);
    expect(errors.env).toContain("Duplicate name");
    expect(buildMcpSaveRequest(fields).ok).toBe(false);
  });
});
