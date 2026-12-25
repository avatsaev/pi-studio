import { describe, expect, it } from "vitest";

import * as protocol from "./index.js";
import { mcpServersImportRequestSchema } from "./messages.js";
import {
  mcpCollisionKey,
  mcpConfigFileSchema,
  mcpEntryExposureSchema,
  mcpExposureSchema,
  mcpImportIssuesReason,
  mcpIssueReason,
  mcpServerEntryIssue,
  mcpServerEntrySchema,
  mcpServerNameIssue,
  mcpServerNameSchema,
} from "./mcp-servers.js";

// Verbatim from Pi's docs/mcp.md § Configure servers, including `${DOCS_TOKEN}` and the trailing
// description, with the `$schema` line the docs tell users to add.
const PI_DOCS_CONFIG = {
  $schema: "https://pi.dev/schemas/mcp.schema.json",
  mcpServers: {
    filesystem: {
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    },
    docs: {
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer ${DOCS_TOKEN}" },
      description: "Search and read the product documentation",
    },
  },
};

// Verbatim from Pi's docs/mcp.md § Control tool exposure.
const PI_DOCS_EXPOSURE_EXAMPLE = {
  mcpServers: {
    github: {
      url: "https://api.githubcopilot.com/mcp/",
      exposure: "deferred",
      toolExposure: {
        search_code: "direct",
        "get_*": "codemode",
        "delete_*": "hidden",
      },
    },
  },
};

describe("mcpServerNameSchema", () => {
  it.each(["a", "filesystem", "dev-radius", "dev_radius", "A0-_9", "-", "_"])(
    "accepts %j",
    (name) => {
      expect(mcpServerNameSchema.safeParse(name).success).toBe(true);
    },
  );

  it.each(["", "has space", "a.b", "a/b", "a:b", "ü", "a\n"])("rejects %j", (name) => {
    expect(mcpServerNameSchema.safeParse(name).success).toBe(false);
  });

  it("has no length cap (Pi's rule is the regex alone)", () => {
    expect(mcpServerNameSchema.safeParse("a".repeat(200)).success).toBe(true);
  });
});

describe("mcpCollisionKey", () => {
  it("maps '-' to '_' so a-b and a_b collide", () => {
    expect(mcpCollisionKey("a-b")).toBe("a_b");
    expect(mcpCollisionKey("a_b")).toBe("a_b");
    expect(mcpCollisionKey("a-b")).toBe(mcpCollisionKey("a_b"));
    expect(mcpCollisionKey("a--b-c")).toBe("a__b_c");
    expect(mcpCollisionKey("plain")).toBe("plain");
  });
});

describe("exposures", () => {
  it("mcpExposureSchema accepts the four canonical values only", () => {
    for (const value of ["codemode", "deferred", "direct", "hidden"]) {
      expect(mcpExposureSchema.safeParse(value).success).toBe(true);
    }
    expect(mcpExposureSchema.safeParse("codemode-deferred").success).toBe(false);
    expect(mcpExposureSchema.safeParse("bogus").success).toBe(false);
  });

  it("the entry accepts the codemode-deferred alias for exposure and toolExposure", () => {
    expect(mcpEntryExposureSchema.safeParse("codemode-deferred").success).toBe(true);
    const entry = {
      command: "npx",
      exposure: "codemode-deferred",
      toolExposure: { "search_*": "codemode-deferred", "*": "hidden" },
    };
    const parsed = mcpServerEntrySchema.parse(entry);
    expect(parsed.exposure).toBe("codemode-deferred");
    expect(parsed.toolExposure).toEqual({ "search_*": "codemode-deferred", "*": "hidden" });
  });
});

describe("mcpServerEntrySchema — valid entries", () => {
  it("accepts a minimal stdio entry", () => {
    expect(mcpServerEntrySchema.parse({ command: "npx" })).toEqual({ command: "npx" });
  });

  it("accepts a full stdio entry", () => {
    const entry = {
      type: "stdio",
      command: "~/bin/server",
      args: ["--stdio", "."],
      env: { TOKEN: "${GITHUB_TOKEN}", LITERAL: "x" },
      cwd: "/work",
      enabled: false,
      protocol: "2026-07-28",
      description: "Local tools",
      timeout: 60,
      exposure: "codemode",
      toolExposure: { "read_*": "direct" },
    };
    expect(mcpServerEntrySchema.parse(entry)).toEqual(entry);
  });

  it("accepts a minimal HTTP entry and both HTTP type spellings", () => {
    expect(mcpServerEntrySchema.parse({ url: "https://example.com/mcp" })).toEqual({
      url: "https://example.com/mcp",
    });
    expect(
      mcpServerEntrySchema.safeParse({ type: "http", url: "http://example.com/mcp" }).success,
    ).toBe(true);
    expect(
      mcpServerEntrySchema.safeParse({ type: "streamable-http", url: "https://example.com/mcp" })
        .success,
    ).toBe(true);
  });

  it("accepts HTTP with headers and oauth client fields, keeping unknown oauth keys", () => {
    const entry = {
      url: "https://example.com/mcp",
      headers: { Authorization: "Bearer ${TOKEN}" },
      oauth: {
        clientId: "id",
        clientSecret: "!echo secret",
        callbackPort: 3334,
        futureField: { nested: true },
      },
      timeout: 0.5,
      exposure: "deferred",
      protocol: "auto",
    };
    expect(mcpServerEntrySchema.parse(entry)).toEqual(entry);
  });

  it.each([
    [
      "all eight client fields",
      {
        clientId: "id",
        clientSecret: "secret",
        callbackPort: 3334,
        callbackUrl: "http://127.0.0.1:3334/callback",
        scope: "read write",
        clientName: "Pi Studio",
        clientRegistration: "dcr",
        authServerMetadataUrl: "https://auth.example.com/.well-known/oauth-authorization-server",
      },
    ],
    ["a loopback http metadata URL", { authServerMetadataUrl: "http://localhost:8080/meta" }],
    ["an IPv6 loopback metadata URL", { authServerMetadataUrl: "http://[::1]:8080/meta" }],
    ["cimd without a callbackUrl", { clientRegistration: "cimd" }],
    [
      "cimd with a localhost /callback URI",
      { clientRegistration: "cimd", callbackUrl: "http://localhost:4321/callback" },
    ],
    [
      "cimd with a 127.0.0.1 /callback URI",
      { clientRegistration: "cimd", callbackUrl: "http://127.0.0.1/callback" },
    ],
    ["auto registration with a clientId", { clientRegistration: "auto", clientId: "id" }],
    [
      "a callbackUrl without a port and a callbackPort",
      { callbackUrl: "http://127.0.0.1/callback", callbackPort: 3334 },
    ],
    ["a padded clientName", { clientName: "  Pi  " }],
    ["an unknown oauth key", { whatever: true }],
  ])("accepts oauth with %s (Pi loads it)", (_name, oauth) => {
    expect(mcpServerEntrySchema.safeParse({ url: "https://example.com/mcp", oauth }).success).toBe(
      true,
    );
  });

  it.each(["http://localhost:3000/mcp", "http://127.0.0.1:3000/mcp", "http://[::1]:3000/mcp"])(
    "accepts auth on loopback http: %s",
    (url) => {
      expect(mcpServerEntrySchema.safeParse({ url, auth: { provider: "openai" } }).success).toBe(
        true,
      );
    },
  );

  it("accepts auth on a remote https: URL", () => {
    expect(
      mcpServerEntrySchema.safeParse({
        url: "https://example.com/mcp",
        auth: { provider: "anthropic" },
      }).success,
    ).toBe(true);
  });

  it("keeps unknown keys on the entry and on auth/oauth", () => {
    const parsed = mcpServerEntrySchema.parse({
      command: "npx",
      futureField: { a: 1 },
    });
    expect(parsed.futureField).toEqual({ a: 1 });

    const http = mcpServerEntrySchema.parse({
      url: "https://example.com/mcp",
      auth: { provider: "openai", extra: "kept" },
      oauth: { clientId: "id", extra: "kept" },
      somethingNew: true,
    });
    expect(http.auth).toEqual({ provider: "openai", extra: "kept" });
    expect(http.oauth).toEqual({ clientId: "id", extra: "kept" });
    expect(http.somethingNew).toBe(true);
  });
});

describe("mcpServerEntrySchema — invalid entries", () => {
  const cases: Array<[string, unknown]> = [
    ["both command and url", { command: "npx", url: "https://example.com/mcp" }],
    ["neither command nor url", {}],
    ["neither with a type", { type: "stdio" }],
    ["type sse", { type: "sse", url: "https://example.com/mcp" }],
    ["type stdio with url", { type: "stdio", url: "https://example.com/mcp" }],
    ["type http with command", { type: "http", command: "npx" }],
    ["type streamable-http with command", { type: "streamable-http", command: "npx" }],
    ["auth on stdio", { command: "npx", auth: { provider: "openai" } }],
    ["auth on remote http:", { url: "http://example.com/mcp", auth: { provider: "openai" } }],
    ["auth with an empty provider", { url: "https://example.com/mcp", auth: { provider: "" } }],
    ["auth without a provider", { url: "https://example.com/mcp", auth: {} }],
    ["auth not an object", { url: "https://example.com/mcp", auth: "openai" }],
    ["timeout 0", { command: "npx", timeout: 0 }],
    ["negative timeout", { command: "npx", timeout: -5 }],
    ["non-numeric timeout", { command: "npx", timeout: "60" }],
    ["bad exposure", { command: "npx", exposure: "sometimes" }],
    ["bad toolExposure value", { command: "npx", toolExposure: { "*": "sometimes" } }],
    ["toolExposure not a record", { command: "npx", toolExposure: [] }],
    ["bad protocol", { command: "npx", protocol: "2025-11-25" }],
    ["url not http(s)", { url: "ftp://example.com/mcp" }],
    ["url unparseable", { url: "not a url" }],
    ["args not an array", { command: "npx", args: "-y" }],
    ["non-string arg", { command: "npx", args: ["-y", 1] }],
    ["env value not a string", { command: "npx", env: { TOKEN: 1 } }],
    ["header value not a string", { url: "https://example.com/mcp", headers: { X: 1 } }],
    [
      "header value with CR",
      { url: "https://example.com/mcp", headers: { "X-Test": "line1\rline2" } },
    ],
    [
      "header value with LF",
      { url: "https://example.com/mcp", headers: { "X-Test": "line1\nline2" } },
    ],
    [
      "header value with NUL",
      { url: "https://example.com/mcp", headers: { "X-Test": "line1\0line2" } },
    ],
    ["oauth not an object", { url: "https://example.com/mcp", oauth: "id" }],
    ["oauth an array", { url: "https://example.com/mcp", oauth: [] }],
    [
      "oauth.callbackPort not a number",
      { url: "https://example.com/mcp", oauth: { callbackPort: "x" } },
    ],
    ["oauth.callbackPort zero", { url: "https://example.com/mcp", oauth: { callbackPort: 0 } }],
    [
      "oauth.callbackPort above 65535",
      { url: "https://example.com/mcp", oauth: { callbackPort: 65536 } },
    ],
    [
      "oauth.callbackPort not an integer",
      { url: "https://example.com/mcp", oauth: { callbackPort: 80.5 } },
    ],
    [
      "oauth.callbackUrl not http",
      { url: "https://example.com/mcp", oauth: { callbackUrl: "https://localhost:3334/cb" } },
    ],
    [
      "oauth.callbackUrl not loopback",
      { url: "https://example.com/mcp", oauth: { callbackUrl: "http://example.com/cb" } },
    ],
    [
      "oauth.callbackUrl with a query",
      { url: "https://example.com/mcp", oauth: { callbackUrl: "http://localhost:3334/cb?x=1" } },
    ],
    [
      "oauth.callbackUrl with a fragment",
      { url: "https://example.com/mcp", oauth: { callbackUrl: "http://localhost:3334/cb#x" } },
    ],
    [
      "oauth.callbackUrl and callbackPort naming different ports",
      {
        url: "https://example.com/mcp",
        oauth: { callbackUrl: "http://localhost:3334/cb", callbackPort: 4321 },
      },
    ],
    ["oauth.clientId not a string", { url: "https://example.com/mcp", oauth: { clientId: 5 } }],
    [
      "oauth.clientSecret not a string",
      { url: "https://example.com/mcp", oauth: { clientSecret: 5 } },
    ],
    ["oauth.scope not a string", { url: "https://example.com/mcp", oauth: { scope: 5 } }],
    ["oauth.clientName empty", { url: "https://example.com/mcp", oauth: { clientName: "" } }],
    ["oauth.clientName blank", { url: "https://example.com/mcp", oauth: { clientName: "   " } }],
    [
      "oauth.clientRegistration unknown",
      { url: "https://example.com/mcp", oauth: { clientRegistration: "dynamic" } },
    ],
    [
      "cimd with oauth.clientId",
      {
        url: "https://example.com/mcp",
        oauth: { clientRegistration: "cimd", clientId: "id" },
      },
    ],
    [
      "cimd with oauth.clientName",
      {
        url: "https://example.com/mcp",
        oauth: { clientRegistration: "cimd", clientName: "Pi" },
      },
    ],
    [
      "cimd with a callbackUrl outside /callback",
      {
        url: "https://example.com/mcp",
        oauth: { clientRegistration: "cimd", callbackUrl: "http://localhost:3334/other" },
      },
    ],
    [
      "cimd with an IPv6 loopback callbackUrl",
      {
        url: "https://example.com/mcp",
        oauth: { clientRegistration: "cimd", callbackUrl: "http://[::1]:3334/callback" },
      },
    ],
    [
      "oauth.authServerMetadataUrl over remote http",
      {
        url: "https://example.com/mcp",
        oauth: { authServerMetadataUrl: "http://example.com/meta" },
      },
    ],
    [
      "oauth.authServerMetadataUrl unparseable",
      { url: "https://example.com/mcp", oauth: { authServerMetadataUrl: "not a url" } },
    ],
    ["command not a string", { command: 1 }],
    ["enabled not a boolean", { command: "npx", enabled: "yes" }],
    ["description not a string", { command: "npx", description: 3 }],
  ];

  it.each(cases)("rejects %s", (_name, entry) => {
    expect(mcpServerEntrySchema.safeParse(entry).success).toBe(false);
  });

  it("names the oauth field in the reason", () => {
    const reason = mcpServerEntryIssue({
      url: "https://example.com/mcp",
      oauth: { callbackPort: 3334, callbackUrl: "http://localhost:4321/cb" },
    });
    expect(reason).toBe("oauth.callbackUrl and oauth.callbackPort name different ports");
  });
});

describe("mcpConfigFileSchema", () => {
  it("parses Pi's docs example verbatim, and each entry validates", () => {
    const config = mcpConfigFileSchema.parse(PI_DOCS_CONFIG);
    expect(config.$schema).toBe("https://pi.dev/schemas/mcp.schema.json");
    expect(config.mcpServers).toEqual(PI_DOCS_CONFIG.mcpServers);
    for (const entry of Object.values(config.mcpServers ?? {})) {
      expect(mcpServerEntrySchema.safeParse(entry).success).toBe(true);
    }
    expect(mcpServerEntrySchema.safeParse(PI_DOCS_CONFIG.mcpServers.filesystem).success).toBe(true);
    expect(mcpServerEntrySchema.safeParse(PI_DOCS_CONFIG.mcpServers.docs).success).toBe(true);
  });

  it("parses Pi's toolExposure docs example verbatim", () => {
    const config = mcpConfigFileSchema.parse(PI_DOCS_EXPOSURE_EXAMPLE);
    const github = config.mcpServers?.github;
    expect(mcpServerEntrySchema.parse(github)).toEqual(PI_DOCS_EXPOSURE_EXAMPLE.mcpServers.github);
  });

  it("keeps unknown top-level keys, $schema and autoEnableCodemode", () => {
    const doc = {
      $schema: "https://pi.dev/schemas/mcp.schema.json",
      autoEnableCodemode: false,
      mcpServers: {},
      futureTopLevel: { a: 1 },
    };
    expect(mcpConfigFileSchema.parse(doc)).toEqual(doc);
  });

  it("does not validate entries as a whole (callers validate one by one)", () => {
    const doc = { mcpServers: { bad: { timeout: 0 }, worse: 42 } };
    const parsed = mcpConfigFileSchema.parse(doc);
    expect(parsed.mcpServers).toEqual(doc.mcpServers);
  });

  it("accepts an empty object", () => {
    expect(mcpConfigFileSchema.parse({})).toEqual({});
  });

  it.each([
    ["a non-object root", "mcp"],
    ["mcpServers not an object", { mcpServers: [] }],
    ["mcpServers null", { mcpServers: null }],
    ["$schema not a string", { $schema: 1 }],
    ["autoEnableCodemode not a boolean", { autoEnableCodemode: "yes" }],
  ])("rejects %s", (_name, input) => {
    expect(mcpConfigFileSchema.safeParse(input).success).toBe(false);
  });
});

describe("issue helpers", () => {
  it("returns undefined for valid entries and names", () => {
    expect(mcpServerEntryIssue({ command: "npx" })).toBeUndefined();
    expect(mcpServerEntryIssue({ url: "https://example.com/mcp" })).toBeUndefined();
    expect(mcpServerNameIssue("dev-radius")).toBeUndefined();
  });

  it("returns the first issue as a short readable reason", () => {
    const timeout = mcpServerEntryIssue({ command: "npx", timeout: 0 });
    expect(timeout).toContain("timeout");
    expect(timeout).toContain("positive");

    expect(mcpServerEntryIssue({})).toContain('"url"');
    expect(mcpServerEntryIssue({ command: "npx", url: "https://example.com/mcp" })).toContain(
      "both",
    );
    expect(
      mcpServerEntryIssue({ url: "https://example.com/mcp", auth: { provider: "" } }),
    ).toContain("provider");
    expect(mcpServerEntryIssue({ url: "https://example.com/mcp", exposure: "nope" })).toContain(
      "exposure",
    );
    expect(mcpServerNameIssue("has space")).toContain("letters");
  });

  it("mcpIssueReason formats a ZodError's first issue", () => {
    const result = mcpServerEntrySchema.safeParse({ command: "npx", timeout: -1 });
    if (result.success) throw new Error("expected failure");
    expect(mcpIssueReason(result.error)).toContain("timeout");
  });

  it("mcpImportIssuesReason names every bad server with its reason", () => {
    const both = { command: "npx", url: "https://example.com/mcp" };
    const badType = { command: "npx", args: 5, timeout: "soon" };
    const badUrl = { url: "ftp://example.com/mcp" };
    const error = mcpServersImportRequestSchema.safeParse({
      type: "mcp_servers_import_request",
      requestId: "r1",
      servers: { good: { command: "npx" }, both, badType, badUrl },
      replace: {},
    });
    if (error.success) throw new Error("expected failure");
    const reason = mcpImportIssuesReason(error.error);
    expect(reason).toMatch(/^invalid entries: /);
    expect(reason).toContain('both (has both "command" and "url"');
    expect(reason).toContain(
      "badType (args: Expected array, received number; timeout: Expected number, received string)",
    );
    expect(reason).toContain("badUrl (url must be an http or https URL)");
    expect(reason).not.toContain("good");
  });

  it("mcpImportIssuesReason names an invalid server name beside a bad entry", () => {
    const error = mcpServersImportRequestSchema.safeParse({
      type: "mcp_servers_import_request",
      requestId: "r1",
      servers: {
        "bad name": { command: "npx" },
        both: { command: "npx", url: "https://example.com/mcp" },
      },
      replace: {},
    });
    if (error.success) throw new Error("expected failure");
    const reason = mcpImportIssuesReason(error.error);
    expect(reason).toContain('bad name (must contain only letters, digits, "_" and "-")');
    expect(reason).toContain('both (has both "command" and "url"');
  });

  it("mcpImportIssuesReason names -/_ collisions beside an entry that fails the mirror", () => {
    const rawServers = {
      "a-b": { command: "npx" },
      a_b: { command: "npx", url: "https://example.com/mcp" },
    };
    const error = mcpServersImportRequestSchema.safeParse({
      type: "mcp_servers_import_request",
      requestId: "r1",
      servers: rawServers,
      replace: {},
    });
    if (error.success) throw new Error("expected failure");
    const reason = mcpImportIssuesReason(error.error, rawServers);
    expect(reason).toContain("a-b");
    expect(reason).toContain("a_b");
    expect(reason).toContain('a_b (has both "command" and "url"');
    expect(reason).toContain('collides with "a-b"');
    expect(reason).toContain('a-b (collides with "a_b")');
  });

  it("mcpImportIssuesReason reports a malformed request outside the servers record", () => {
    const malformed = mcpServersImportRequestSchema.safeParse({
      type: "mcp_servers_import_request",
      requestId: "r1",
      servers: [],
      replace: {},
    });
    if (malformed.success) throw new Error("expected failure");
    expect(mcpImportIssuesReason(malformed.error)).toBe("servers: Expected object, received array");
  });
});

describe("package root export", () => {
  it("exports the mirror from @av-pi-studio/protocol", () => {
    expect(protocol.mcpServerEntrySchema).toBe(mcpServerEntrySchema);
    expect(protocol.mcpServerNameSchema).toBe(mcpServerNameSchema);
    expect(protocol.mcpExposureSchema).toBe(mcpExposureSchema);
    expect(protocol.mcpConfigFileSchema).toBe(mcpConfigFileSchema);
    expect(protocol.mcpCollisionKey).toBe(mcpCollisionKey);
    expect(protocol.mcpServerEntryIssue).toBe(mcpServerEntryIssue);
  });
});
