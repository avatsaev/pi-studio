import { describe, expect, it } from "vitest";
import type { McpServerView, McpStatusSnapshot } from "@av-pi-studio/protocol";

import {
  mcpCommandBasename,
  mcpPanelRows,
  mcpRefusalText,
  mcpSecretDisplay,
  mcpServerRowView,
  mcpServersView,
  mcpSignOutOffered,
  mcpStatusChip,
  mcpTransportSummary,
  mcpUrlHost,
} from "./mcp-servers-view.js";

function server(overrides: Partial<McpServerView> = {}): McpServerView {
  return {
    name: "local",
    entryHash: "hash",
    transport: "stdio",
    valid: true,
    enabled: true,
    command: "/usr/local/bin/npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    ...overrides,
  };
}

function snapshot(overrides: Partial<McpStatusSnapshot> = {}): McpStatusSnapshot {
  return {
    state: "ready",
    checkedAt: 1_700_000_000_000,
    servers: [],
    configErrors: [],
    ...overrides,
  };
}

describe("transport summary", () => {
  it("uses the command basename plus args for stdio", () => {
    expect(mcpTransportSummary(server())).toBe("npx -y @modelcontextprotocol/server-filesystem .");
    expect(mcpCommandBasename("~/bin/mcp-server")).toBe("mcp-server");
    expect(mcpCommandBasename("C:\\Program Files\\node.exe")).toBe("node.exe");
  });

  it("keeps an empty argument as written", () => {
    expect(mcpTransportSummary(server({ command: "npx", args: ["a", "", "b"] }))).toBe("npx a  b");
  });

  it("uses the URL host for HTTP (with port) and falls back for a malformed URL", () => {
    expect(
      mcpTransportSummary(server({ transport: "http", url: "https://mcp.example.com/mcp" })),
    ).toBe("mcp.example.com");
    expect(
      mcpTransportSummary(server({ transport: "http", url: "http://localhost:3000/mcp" })),
    ).toBe("localhost:3000");
    expect(mcpUrlHost("not a url")).toBe("not a url");
  });
});

describe("status chips", () => {
  it("is Checking before a status run, while none or running", () => {
    for (const status of [undefined, snapshot({ state: "none" }), snapshot({ state: "running" })]) {
      expect(mcpStatusChip(server(), status)).toEqual({
        kind: "checking",
        label: "Checking…",
        variant: "muted",
      });
    }
  });

  it("shows connected · N tools with singular/plural and the tool count", () => {
    const two = mcpStatusChip(
      server(),
      snapshot({
        servers: [
          {
            name: "local",
            state: "connected",
            tools: [
              { name: "echo", exposure: "codemode" },
              { name: "add", exposure: "direct" },
            ],
          },
        ],
      }),
    );
    expect(two).toEqual({
      kind: "connected",
      label: "Connected · 2 tools",
      variant: "success",
      toolCount: 2,
    });

    const one = mcpStatusChip(
      server(),
      snapshot({
        servers: [
          { name: "local", state: "connected", tools: [{ name: "echo", exposure: "codemode" }] },
        ],
      }),
    );
    expect(one.label).toBe("Connected · 1 tool");
  });

  it("shows needs sign-in, failed, disabled and disconnected states", () => {
    const cases: Array<[string, string, string]> = [
      ["needs-auth", "Needs sign-in", "warning"],
      ["failed", "Failed", "error"],
      ["disabled", "Disabled", "muted"],
      ["disconnected", "Disconnected", "warning"],
    ];
    for (const [state, label, variant] of cases) {
      expect(
        mcpStatusChip(server(), snapshot({ servers: [{ name: "local", state, tools: [] }] })),
      ).toEqual(expect.objectContaining({ label, variant }));
    }
  });

  it("shows disabled without asking Pi when the stored entry is disabled", () => {
    expect(mcpStatusChip(server({ enabled: false }), snapshot())).toEqual({
      kind: "disabled",
      label: "Disabled",
      variant: "muted",
    });
  });

  it("passes an unknown Pi state through", () => {
    expect(
      mcpStatusChip(
        server(),
        snapshot({ servers: [{ name: "local", state: "probing", tools: [] }] }),
      ),
    ).toEqual({ kind: "unknown", label: "probing", variant: "muted" });
  });

  it("shows unavailable with its reason on every row, even disabled ones (D25)", () => {
    for (const [reason, text] of [
      ["timeout", "timed out"],
      ["spawn_failed", "could not start Pi"],
      ["unparsable", "could not read Pi's status"],
    ] as const) {
      const status = snapshot({ state: "unavailable", reason });
      const rows = mcpServersView([server(), server({ name: "off", enabled: false })], status);
      for (const row of rows) {
        expect(row.chip.kind).toBe("unavailable");
        expect(row.chip.label).toBe(`Unavailable (${text})`);
        expect(row.chip.reason).toBe(reason);
        expect(row.chip.variant).toBe("error");
      }
    }
  });

  it("is unavailable when a finished run has no row for the server", () => {
    expect(mcpStatusChip(server(), snapshot({ servers: [] }))).toEqual({
      kind: "unavailable",
      label: "Unavailable",
      variant: "warning",
    });
    expect(mcpStatusChip(server({ valid: false }), snapshot({ servers: [] }), false)).toEqual({
      kind: "unavailable",
      label: "Unavailable",
      variant: "warning",
    });
  });

  it("is Checking for a missing row only while the status query is fetching", () => {
    expect(mcpStatusChip(server(), snapshot({ servers: [] }), true)).toEqual({
      kind: "checking",
      label: "Checking…",
      variant: "muted",
    });
    const rows = mcpServersView([server({ name: "fresh" })], snapshot({ servers: [] }), true);
    expect(rows[0]?.chip.kind).toBe("checking");
  });

  it("shows Checking while fetching even when the cached snapshot is unavailable", () => {
    const stale = snapshot({ state: "unavailable", reason: "timeout" });
    expect(mcpStatusChip(server(), stale, false)).toEqual({
      kind: "unavailable",
      label: "Unavailable (timed out)",
      variant: "error",
      reason: "timeout",
    });
    expect(mcpStatusChip(server(), stale, true)).toEqual({
      kind: "checking",
      label: "Checking…",
      variant: "muted",
    });
  });

  it("panel rows pass the status query's isFetching through to the chips", () => {
    const ready = snapshot({ servers: [] });
    expect(
      mcpPanelRows([server({ name: "fresh" })], { data: ready, isFetching: true })[0]?.chip,
    ).toEqual({ kind: "checking", label: "Checking…", variant: "muted" });
    expect(
      mcpPanelRows([server({ name: "fresh" })], { data: ready, isFetching: false })[0]?.chip,
    ).toEqual({ kind: "unavailable", label: "Unavailable", variant: "warning" });
    const staleTimeout = snapshot({ state: "unavailable", reason: "timeout" });
    expect(
      mcpPanelRows([server({ name: "fresh" })], { data: staleTimeout, isFetching: true })[0]?.chip
        .kind,
    ).toBe("checking");
  });
});

describe("sign-out rules (P8)", () => {
  it("is never offered for stdio", () => {
    expect(mcpSignOutOffered(server())).toBe(false);
  });

  it("is offered for a bare HTTP server", () => {
    expect(mcpSignOutOffered(server({ transport: "http", url: "https://example.com/mcp" }))).toBe(
      true,
    );
  });

  it("is not offered when an Authorization header is set in any casing", () => {
    for (const header of ["Authorization", "authorization", "AUTHORIZATION"]) {
      expect(
        mcpSignOutOffered(
          server({
            transport: "http",
            url: "https://example.com/mcp",
            headers: { [header]: { kind: "reference", value: "Bearer ${TOKEN}" } },
          }),
        ),
      ).toBe(false);
    }
  });

  it("is still offered with a non-Authorization header", () => {
    expect(
      mcpSignOutOffered(
        server({
          transport: "http",
          url: "https://example.com/mcp",
          headers: { "X-Api-Key": { kind: "set" } },
        }),
      ),
    ).toBe(true);
  });

  it("is not offered with auth.provider (a provider token, not OAuth)", () => {
    expect(
      mcpSignOutOffered(
        server({ transport: "http", url: "https://example.com/mcp", authProvider: "openai" }),
      ),
    ).toBe(false);
  });

  it("is not offered for an invalid entry Pi does not load", () => {
    expect(
      mcpSignOutOffered(
        server({
          transport: "http",
          url: "https://example.com/mcp",
          valid: false,
          invalidReason: "something",
        }),
      ),
    ).toBe(false);
  });
});

describe("secret display", () => {
  it("shows a reference as written and a stored secret as set (D7)", () => {
    expect(mcpSecretDisplay({ kind: "reference", value: "Bearer ${TOKEN}" })).toBe(
      "Bearer ${TOKEN}",
    );
    expect(mcpSecretDisplay({ kind: "set" })).toBe("set");
  });
});

describe("row views", () => {
  it("carries tools with exposure, the last error, login hint and form editability", () => {
    const status = snapshot({
      servers: [
        {
          name: "remote",
          state: "needs-auth",
          tools: [{ name: "search", exposure: "deferred" }],
          resources: true,
          error: "401 unauthorized",
        },
      ],
    });
    const row = mcpServerRowView(
      server({ name: "remote", transport: "http", url: "https://mcp.example.com/mcp" }),
      status,
    );
    expect(row.transportSummary).toBe("mcp.example.com");
    expect(row.chip).toEqual(
      expect.objectContaining({ kind: "needs-auth", label: "Needs sign-in", variant: "warning" }),
    );
    expect(row.tools).toEqual([{ name: "search", exposure: "deferred" }]);
    expect(row.resources).toBe(true);
    expect(row.error).toBe("401 unauthorized");
    expect(row.loginHint).toBe("/mcp login remote");
    expect(row.signOutOffered).toBe(true);
    expect(row.formEditable).toBe(true);
    expect(row.invalidReason).toBeNull();
  });

  it("marks an invalid row non-editable and exposes the reason; no login hint without needs-auth", () => {
    const row = mcpServerRowView(
      server({
        valid: false,
        invalidReason: 'type "sse" needs a "url"',
        enabled: true,
      }),
      snapshot({ servers: [{ name: "local", state: "connected", tools: [] }] }),
    );
    expect(row.formEditable).toBe(false);
    expect(row.valid).toBe(false);
    expect(row.invalidReason).toBe('type "sse" needs a "url"');
    expect(row.loginHint).toBeNull();
  });

  it("keeps the last known tools, error, resources and sign-in hint during a status run (review C)", () => {
    const status = snapshot({
      state: "running",
      servers: [
        {
          name: "remote",
          state: "needs-auth",
          tools: [{ name: "search", exposure: "deferred" }],
          resources: true,
          error: "401 unauthorized",
        },
      ],
    });
    const row = mcpServerRowView(
      server({ name: "remote", transport: "http", url: "https://mcp.example.com/mcp" }),
      status,
    );
    expect(row.chip).toEqual({ kind: "checking", label: "Checking…", variant: "muted" });
    expect(row.tools).toEqual([{ name: "search", exposure: "deferred" }]);
    expect(row.error).toBe("401 unauthorized");
    expect(row.resources).toBe(true);
    expect(row.loginHint).toBe("/mcp login remote");
  });

  it("does not show a sign-in hint on a disabled server even during a run", () => {
    const status = snapshot({
      state: "running",
      servers: [{ name: "remote", state: "needs-auth", tools: [] }],
    });
    const row = mcpServerRowView(
      server({
        name: "remote",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        enabled: false,
      }),
      status,
    );
    expect(row.chip.kind).toBe("disabled");
    expect(row.loginHint).toBeNull();
  });

  it("keeps the listed order", () => {
    const rows = mcpServersView([server({ name: "b" }), server({ name: "a" })], snapshot());
    expect(rows.map((row) => row.name)).toEqual(["b", "a"]);
  });
});

describe("refusal code → user text", () => {
  it.each([
    "stale",
    "exists",
    "invalid",
    "too_large",
    "config_unreadable",
    "write_failed",
    "sign_out_failed",
    "spawn_failed",
    "not_oauth",
    "not_found",
  ])("maps %s to a readable message", (code) => {
    const text = mcpRefusalText(code);
    expect(text).toBeTruthy();
    expect(text).not.toBe(code);
  });

  it("prefers the daemon's own message when present", () => {
    expect(mcpRefusalText("stale", '"a" changed on disk since it was listed')).toBe(
      '"a" changed on disk since it was listed',
    );
    expect(mcpRefusalText("invalid", "   ")).toBe("The entry is invalid.");
  });

  it("renders an unknown code verbatim and null without an error", () => {
    expect(mcpRefusalText("some_future_error")).toBe("some_future_error");
    expect(mcpRefusalText(undefined)).toBeNull();
  });
});
