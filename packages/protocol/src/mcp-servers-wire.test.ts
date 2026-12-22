import { describe, expect, expectTypeOf, it } from "vitest";

import { SERVER_FEATURES, SERVER_FEATURE_COMPAT } from "./client-capabilities.js";
import {
  MCP_SERVERS_ERROR_CODES,
  agentStreamEventSchema,
  mcpServersChangedSchema,
  mcpServersImportRequestSchema,
  mcpServersStatusUpdateSchema,
  mcpStatusSnapshotSchema,
  mcpServerViewSchema,
  secretViewSchema,
  sessionEnvelopeSchema,
  sessionMessageSchema,
  sessionMessageUnionSchema,
  type McpServerView,
  type SecretView,
} from "./messages.js";

const entry = { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "."] };
const httpEntry = {
  url: "https://example.com/mcp",
  headers: { Authorization: "Bearer ${DOCS_TOKEN}" },
};

const view: McpServerView = {
  name: "filesystem",
  entryHash: "a".repeat(64),
  transport: "stdio",
  valid: true,
  enabled: true,
  exposure: "codemode",
  toolExposure: { read_file: "direct" },
  description: "Local files",
  timeout: 30,
  protocol: "auto",
  command: entry.command,
  args: entry.args,
  cwd: "/work",
  env: {
    TOKEN: { kind: "reference", value: "${TOKEN}" },
    API_KEY: { kind: "set" },
  },
};

const httpView: McpServerView = {
  name: "docs",
  entryHash: "b".repeat(64),
  transport: "http",
  valid: true,
  enabled: false,
  url: httpEntry.url,
  headers: { Authorization: { kind: "reference", value: "Bearer ${DOCS_TOKEN}" } },
  authProvider: "github",
  hasOAuthClient: true,
};

const invalidView: McpServerView = {
  name: "broken",
  entryHash: "c".repeat(64),
  transport: "http",
  valid: false,
  invalidReason: "url must be an http or https URL",
  enabled: true,
};

const status = {
  state: "unavailable",
  reason: "timeout",
  checkedAt: 1_767_225_600_000,
  durationMs: 90_000,
  servers: [
    {
      name: "filesystem",
      state: "connected",
      tools: [{ name: "read_file", exposure: "codemode" }],
      resources: true,
    },
    {
      name: "docs",
      state: "failed",
      tools: [],
      error: "connect timed out",
      authProvider: "github",
    },
  ],
  configErrors: ["broken: url must be an http or https URL"],
};

const ok = (type: string, extra: Record<string, unknown> = {}) => ({
  type,
  requestId: "r1",
  ok: true,
  ...extra,
});
const refusal = (type: string, error: string) => ({
  type,
  requestId: "r1",
  ok: false,
  error,
  message: "human readable reason",
});

/** The message must be a real union member (no passthrough fallback) and survive a round trip. */
function expectRoundTrip(message: Record<string, unknown>): void {
  expect(sessionMessageUnionSchema.optionsMap.has(message.type as string)).toBe(true);
  expect(sessionMessageSchema.parse(message)).toEqual(message);
  expect(sessionEnvelopeSchema.parse({ type: "session", message }).message).toEqual(message);
}

describe("mcp_servers_* requests", () => {
  it("round-trips list", () => {
    expectRoundTrip({ type: "mcp_servers_list_request", requestId: "r1" });
  });

  it("round-trips save in add and replace mode", () => {
    expectRoundTrip({
      type: "mcp_servers_save_request",
      requestId: "r1",
      name: "filesystem",
      mode: "add",
      entry,
    });
    expectRoundTrip({
      type: "mcp_servers_save_request",
      requestId: "r2",
      name: "docs",
      mode: "replace",
      entry: httpEntry,
      expectedHash: "b".repeat(64),
      keepSecrets: { env: ["TOKEN"], headers: ["Authorization"] },
    });
  });

  it("validates `entry` with the shared entry mirror", () => {
    expect(
      mcpServersImportRequestSchema.safeParse({
        type: "mcp_servers_import_request",
        requestId: "r1",
        servers: { both: { command: "npx", url: "https://example.com/mcp" } },
        replace: {},
      }).success,
    ).toBe(false);
    expect(
      mcpServersImportRequestSchema.safeParse({
        type: "mcp_servers_import_request",
        requestId: "r1",
        servers: { "bad name": { command: "npx" } },
        replace: {},
      }).success,
    ).toBe(false);
    expect(
      sessionMessageSchema.safeParse({
        type: "mcp_servers_save_request",
        requestId: "r1",
        name: "bad",
        mode: "add",
        entry: { command: "npx", auth: { provider: "x" } },
      }).success,
    ).toBe(false);
  });

  it("round-trips patch (enabled, exposure and null exposure)", () => {
    expectRoundTrip({
      type: "mcp_servers_patch_request",
      requestId: "r1",
      name: "filesystem",
      expectedHash: "a".repeat(64),
      enabled: false,
      exposure: "direct",
    });
    expectRoundTrip({
      type: "mcp_servers_patch_request",
      requestId: "r2",
      name: "filesystem",
      expectedHash: "a".repeat(64),
      exposure: null,
    });
    expect(
      sessionMessageSchema.safeParse({
        type: "mcp_servers_patch_request",
        requestId: "r3",
        name: "filesystem",
        expectedHash: "a".repeat(64),
        exposure: "codemode-deferred",
      }).success,
    ).toBe(false);
  });

  it("round-trips remove", () => {
    expectRoundTrip({
      type: "mcp_servers_remove_request",
      requestId: "r1",
      name: "filesystem",
      expectedHash: "a".repeat(64),
      signOut: true,
    });
  });

  it("round-trips import", () => {
    expectRoundTrip({
      type: "mcp_servers_import_request",
      requestId: "r1",
      servers: { filesystem: entry, docs: httpEntry },
      replace: { filesystem: "a".repeat(64) },
    });
  });

  it("round-trips set_options (true, false and null)", () => {
    for (const autoEnableCodemode of [true, false, null]) {
      expectRoundTrip({
        type: "mcp_servers_set_options_request",
        requestId: "r1",
        autoEnableCodemode,
      });
    }
  });

  it("round-trips sign_out", () => {
    expectRoundTrip({ type: "mcp_servers_sign_out_request", requestId: "r1", name: "docs" });
  });

  it("round-trips status with and without refresh", () => {
    expectRoundTrip({ type: "mcp_servers_status_request", requestId: "r1" });
    expectRoundTrip({ type: "mcp_servers_status_request", requestId: "r2", refresh: true });
  });
});

describe("mcp_servers_* responses", () => {
  it("round-trips list ok and config_unreadable", () => {
    expectRoundTrip(
      ok("mcp_servers_list_response", {
        configPath: "/home/u/.pi/mcp.json",
        logPath: "/home/u/.pi/mcp.log",
        servers: [view, httpView, invalidView],
        autoEnableCodemode: true,
        builtinDisabled: false,
      }),
    );
    expectRoundTrip({
      ...refusal("mcp_servers_list_response", "config_unreadable"),
      configPath: "/home/u/.pi/mcp.json",
      logPath: "/home/u/.pi/mcp.log",
    });
  });

  it("round-trips save ok and every documented refusal", () => {
    expectRoundTrip(ok("mcp_servers_save_response", { servers: [view] }));
    for (const error of [
      MCP_SERVERS_ERROR_CODES.invalid,
      MCP_SERVERS_ERROR_CODES.exists,
      MCP_SERVERS_ERROR_CODES.notFound,
      MCP_SERVERS_ERROR_CODES.stale,
      MCP_SERVERS_ERROR_CODES.tooLarge,
      MCP_SERVERS_ERROR_CODES.configUnreadable,
      MCP_SERVERS_ERROR_CODES.writeFailed,
    ]) {
      expectRoundTrip(refusal("mcp_servers_save_response", error));
    }
  });

  it("round-trips patch ok and refusal", () => {
    expectRoundTrip(ok("mcp_servers_patch_response", { servers: [view] }));
    expectRoundTrip(refusal("mcp_servers_patch_response", "stale"));
  });

  it("round-trips remove ok and refusal", () => {
    expectRoundTrip(ok("mcp_servers_remove_response", { servers: [] }));
    expectRoundTrip(refusal("mcp_servers_remove_response", "sign_out_failed"));
  });

  it("round-trips import ok and refusal", () => {
    expectRoundTrip(ok("mcp_servers_import_response", { servers: [view, httpView] }));
    expectRoundTrip(refusal("mcp_servers_import_response", "exists"));
  });

  it("round-trips set_options ok and refusal", () => {
    expectRoundTrip(ok("mcp_servers_set_options_response", { autoEnableCodemode: false }));
    expectRoundTrip(ok("mcp_servers_set_options_response", {}));
    expectRoundTrip(refusal("mcp_servers_set_options_response", "write_failed"));
  });

  it("round-trips sign_out ok and refusal", () => {
    expectRoundTrip(ok("mcp_servers_sign_out_response"));
    expectRoundTrip(refusal("mcp_servers_sign_out_response", "not_oauth"));
  });

  it("round-trips status ok (ready and unavailable) and a refusal-shaped answer", () => {
    expectRoundTrip(ok("mcp_servers_status_response", { status }));
    expectRoundTrip(
      ok("mcp_servers_status_response", {
        status: { state: "none", servers: [], configErrors: [] },
      }),
    );
    expectRoundTrip(refusal("mcp_servers_status_response", "unexpected"));
  });

  it("keeps unknown fields on an answer (append-only)", () => {
    const parsed = sessionMessageSchema.parse({
      type: "mcp_servers_list_response",
      requestId: "r1",
      ok: true,
      configPath: "/mcp.json",
      logPath: "/mcp.log",
      servers: [],
      builtinDisabled: false,
      futureField: 42,
    });
    expect(parsed).toMatchObject({ futureField: 42 });
  });
});

describe("mcp_servers pushes", () => {
  it("round-trips mcp_servers_changed", () => {
    expectRoundTrip({ type: "mcp_servers_changed", reason: "mutation" });
    expectRoundTrip({ type: "mcp_servers_changed", reason: "external" });
    expect(mcpServersChangedSchema.safeParse({ type: "mcp_servers_changed" }).success).toBe(false);
  });

  it("round-trips mcp_servers_status_update (any outcome)", () => {
    expectRoundTrip({ type: "mcp_servers_status_update", status });
    expectRoundTrip({
      type: "mcp_servers_status_update",
      status: { state: "running", servers: [], configErrors: [] },
    });
    expect(
      mcpServersStatusUpdateSchema.safeParse({ type: "mcp_servers_status_update" }).success,
    ).toBe(false);
  });
});

describe("McpServerView and SecretView", () => {
  it("round-trips views and keeps unknown fields", () => {
    for (const item of [view, httpView, invalidView]) {
      expect(mcpServerViewSchema.parse(item)).toEqual(item);
    }
    expect(mcpServerViewSchema.parse({ ...view, future: 1 })).toMatchObject({ future: 1 });
  });

  it("secret values outside SecretView are not representable (runtime and type level)", () => {
    expect(mcpServerViewSchema.safeParse({ ...view, env: { TOKEN: "raw-secret" } }).success).toBe(
      false,
    );
    expect(
      mcpServerViewSchema.safeParse({ ...view, headers: { Authorization: "Bearer raw" } }).success,
    ).toBe(false);
    expect(
      mcpServerViewSchema.safeParse({ ...view, env: { TOKEN: { kind: "reference" } } }).success,
    ).toBe(false);
    expect(secretViewSchema.safeParse({ kind: "sometime" }).success).toBe(false);

    expectTypeOf<NonNullable<McpServerView["env"]>>().toEqualTypeOf<Record<string, SecretView>>();
    expectTypeOf<NonNullable<McpServerView["headers"]>>().toEqualTypeOf<
      Record<string, SecretView>
    >();
    // @ts-expect-error a raw secret string is not a SecretView
    const rawSecret: McpServerView = { ...view, env: { TOKEN: "raw-secret" } };
    void rawSecret;
  });
});

describe("McpStatusSnapshot", () => {
  it("parses a full snapshot and keeps a server row's state an open string", () => {
    expect(mcpStatusSnapshotSchema.parse(status)).toEqual(status);
    expect(
      mcpStatusSnapshotSchema.safeParse({
        state: "ready",
        servers: [{ name: "s", state: "rate-limited", tools: [] }],
        configErrors: [],
      }).success,
    ).toBe(true);
  });

  it("rejects unknown top-level state and reason values", () => {
    expect(
      mcpStatusSnapshotSchema.safeParse({ state: "bogus", servers: [], configErrors: [] }).success,
    ).toBe(false);
    expect(mcpStatusSnapshotSchema.safeParse({ ...status, reason: "bogus" }).success).toBe(false);
  });

  it("does not cap `error` in the schema (2 KiB is a daemon rule)", () => {
    const long = "x".repeat(4_096);
    expect(
      mcpStatusSnapshotSchema.safeParse({
        state: "ready",
        servers: [{ name: "s", state: "failed", tools: [], error: long }],
        configErrors: [],
      }).success,
    ).toBe(true);
  });
});

describe("tool_call parentCallId (no feature flag) and the mcpServers flag", () => {
  const tool = { kind: "tool", name: "mcp__filesystem__read_file" };

  it("parses a tool_call with and without parentCallId", () => {
    const modelCall = agentStreamEventSchema.parse({ kind: "tool_call", callId: "c1", tool });
    expect(modelCall).toMatchObject({ kind: "tool_call", callId: "c1" });
    expect("parentCallId" in modelCall).toBe(false);

    const nested = agentStreamEventSchema.parse({
      kind: "tool_call",
      callId: "c1/1",
      parentCallId: "c1",
      tool,
    });
    expect(nested).toMatchObject({ callId: "c1/1", parentCallId: "c1" });

    expect(
      agentStreamEventSchema.safeParse({ kind: "tool_call", tool, parentCallId: 7 }).success,
    ).toBe(false);
    expect(
      sessionMessageSchema.safeParse({
        type: "agent_stream",
        agentId: "a1",
        event: { kind: "tool_call", callId: "c1/1", parentCallId: "c1", tool },
      }).success,
    ).toBe(true);
  });

  it("advertises SERVER_FEATURES.mcpServers with a COMPAT tag", () => {
    expect(SERVER_FEATURES.mcpServers).toBe("mcpServers");
    expect(SERVER_FEATURE_COMPAT.mcpServers).toMatchObject({
      name: "mcpServers",
      removeBy: "TBD",
    });
    // `addedIn` is the release that first ships the family: the next patch after the highest
    // published npm version when this was written (0.3.35) — not the workspace version floor.
    expect(SERVER_FEATURE_COMPAT.mcpServers.addedIn).toBe("0.3.36");
  });
});
