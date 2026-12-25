import { z } from "zod";

/**
 * Zod mirror of Pi's `mcp.json` server entries (Pi 1.11.0).
 *
 * Pi exports neither its config loader nor its published JSON schema, so the rules of
 * `dist/core/mcp-config-schema.ts` + `dist/core/mcp-servers.ts` (and `@earendil-works/pi-mcp`'s
 * `validateMcpServerConfig`) are mirrored here. The daemon validates writes with it, the workbench
 * form and Paste JSON preview validate before sending, and the daemon's `view()` reports
 * `invalidReason` from it.
 *
 * Unknown fields are kept (`.passthrough()` everywhere), matching Pi's runtime loader and Pi
 * Studio's append-only schema convention. Cross-field rules Pi's JSON schema cannot express
 * (transport selection, `type` consistency, `auth` restrictions, `oauth` rules) are checked in
 * `superRefine`. `oauth` mirrors Pi's own validation of its eight client fields (see
 * {@link mcpOAuthSchema}): an entry Pi would refuse to load is invalid here too.
 */

/** Pi's server-name rule: `/^[A-Za-z0-9_-]+$/`, with no length cap. */
export const mcpServerNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/, 'must contain only letters, digits, "_" and "-"');

/**
 * Collision key for server names: Pi builds tool namespaces as `mcp__<server>` with `-` replaced
 * by `_`, so names that differ only in `-` and `_` count as the same server.
 */
export function mcpCollisionKey(name: string): string {
  return name.replaceAll("-", "_");
}

/** The canonical exposures Pi accepts for `exposure` and `toolExposure` values. */
export const MCP_EXPOSURES = ["codemode", "deferred", "direct", "hidden"] as const;
export type McpExposure = (typeof MCP_EXPOSURES)[number];

/** Older exposure names accepted in configs; Pi resolves them to their canonical value. */
export const MCP_EXPOSURE_ALIASES: Readonly<Record<string, McpExposure>> = {
  "codemode-deferred": "codemode",
};

const MCP_ENTRY_EXPOSURES = [...MCP_EXPOSURES, "codemode-deferred"] as const;
export type McpEntryExposure = (typeof MCP_ENTRY_EXPOSURES)[number];

const EXPOSURE_REASON = '"codemode", "deferred", "direct", or "hidden"';

/** A canonical exposure (wire views, patch requests, forms). */
export const mcpExposureSchema = z.enum(MCP_EXPOSURES, {
  errorMap: () => ({ message: `must be one of ${EXPOSURE_REASON}` }),
});

/** An exposure as allowed inside an `mcp.json` entry, including the `codemode-deferred` alias. */
export const mcpEntryExposureSchema = z.enum(MCP_ENTRY_EXPOSURES, {
  errorMap: () => ({
    message: `must be one of ${EXPOSURE_REASON}, or the alias "codemode-deferred"`,
  }),
});

const mcpServerTypeSchema = z.enum(["stdio", "http", "streamable-http"], {
  errorMap: (issue) =>
    issue.code === z.ZodIssueCode.invalid_enum_value && issue.received === "sse"
      ? {
          message:
            'the legacy "sse" transport is not supported; use a streamable HTTP "url" instead',
        }
      : { message: 'must be "stdio", "http", or "streamable-http"' },
});

const mcpProtocolSchema = z.enum(["auto", "2026-07-28"], {
  errorMap: () => ({ message: 'must be "auto" or "2026-07-28"' }),
});

const mcpAuthSchema = z
  .object({
    provider: z.string().min(1, "must be a provider name"),
  })
  .passthrough();

/** Loopback hostnames allowed to carry `auth` over `http:` (Pi's exact list). */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Pi's `callbackUrl` rule: an http URI on a loopback host, without query or fragment. */
function parseLoopbackRedirectUri(value: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  return parsed.protocol === "http:" &&
    LOOPBACK_HOSTS.has(parsed.hostname) &&
    parsed.search === "" &&
    parsed.hash === ""
    ? parsed
    : undefined;
}

/** Pi's `authServerMetadataUrl` rule: https, or http on a loopback host. */
function isAllowedAuthServerMetadataUrl(value: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" ||
    (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname))
  );
}

/**
 * Mirror of Pi's `oauth` rules: `validateOAuth` in `@earendil-works/pi-mcp` (`dist/config.js`)
 * plus Pi's `checkMetadataDocumentCallback` (`@earendil-works/pi-coding-agent`
 * `dist/core/mcp-servers.js`) for `clientRegistration: "cimd"`. Pi rejects an entry whose `oauth`
 * breaks one of these rules, so the mirror does too. Unknown keys inside `oauth` are kept.
 */
const mcpOAuthSchema = z
  .object({
    clientId: z.string().optional(),
    clientSecret: z.string().optional(),
    callbackPort: z.number().int().min(1).max(65535).optional(),
    callbackUrl: z.string().optional(),
    scope: z.string().optional(),
    clientName: z
      .string()
      .refine((value) => value.trim() !== "", "oauth.clientName must be a non-empty string")
      .optional(),
    clientRegistration: z.enum(["auto", "dcr", "cimd"]).optional(),
    authServerMetadataUrl: z.string().optional(),
  })
  .passthrough()
  .superRefine((oauth, ctx) => {
    const port = oauth.callbackPort;
    let redirect: URL | undefined;
    if (oauth.callbackUrl !== undefined) {
      redirect = parseLoopbackRedirectUri(oauth.callbackUrl);
      if (redirect === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["callbackUrl"],
          message:
            "oauth.callbackUrl must be an http URI on localhost, 127.0.0.1, or [::1] without query or fragment",
        });
      } else if (redirect.port && port !== undefined && Number(redirect.port) !== port) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["callbackUrl"],
          message: "oauth.callbackUrl and oauth.callbackPort name different ports",
        });
      }
    }
    if (oauth.clientRegistration === "cimd") {
      if (oauth.clientId !== undefined || oauth.clientName !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["clientRegistration"],
          message:
            'oauth.clientRegistration "cimd" cannot be combined with oauth.clientId or oauth.clientName',
        });
      }
      // Pi's Client ID Metadata Documents list a `/callback` redirect URI on localhost and
      // 127.0.0.1 only.
      if (
        redirect !== undefined &&
        (redirect.hostname === "[::1]" || redirect.pathname !== "/callback")
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["callbackUrl"],
          message:
            'oauth.clientRegistration "cimd" requires oauth.callbackUrl on localhost or 127.0.0.1 with path /callback',
        });
      }
    }
    if (
      oauth.authServerMetadataUrl !== undefined &&
      !isAllowedAuthServerMetadataUrl(oauth.authServerMetadataUrl)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["authServerMetadataUrl"],
        message:
          "oauth.authServerMetadataUrl must be an https URL, or http on localhost, 127.0.0.1, or [::1]",
      });
    }
  });

const stringRecordSchema = z.record(z.string(), z.string());

/** HTTP header values cannot carry line breaks or NUL bytes (header splitting / invalid header). */
function hasHeaderControlCharacter(value: string): boolean {
  return value.includes("\r") || value.includes("\n") || value.includes("\0");
}

const mcpHeadersSchema = z.record(
  z.string(),
  z.string().refine((value) => !hasHeaderControlCharacter(value), "must not contain CR, LF or NUL"),
);

function parseHttpUrl(value: string): URL | undefined {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : undefined;
}

/**
 * One validated-shape entry of `mcp.json`'s `mcpServers` record: a stdio server (`command`) xor a
 * streamable HTTP server (`url`), both with the shared fields. Unknown keys are kept.
 */
export const mcpServerEntrySchema = z
  .object({
    type: mcpServerTypeSchema.optional(),
    // stdio transport
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    env: stringRecordSchema.optional(),
    cwd: z.string().optional(),
    // streamable HTTP transport
    url: z.string().optional(),
    headers: mcpHeadersSchema.optional(),
    oauth: mcpOAuthSchema.optional(),
    auth: mcpAuthSchema.optional(),
    // shared fields
    enabled: z.boolean().optional(),
    protocol: mcpProtocolSchema.optional(),
    description: z.string().optional(),
    timeout: z.number().positive("must be a positive number of seconds").optional(),
    exposure: mcpEntryExposureSchema.optional(),
    toolExposure: z.record(z.string(), mcpEntryExposureSchema).optional(),
  })
  .passthrough()
  .superRefine((entry, ctx) => {
    const command = entry.command;
    const url = entry.url;
    if (command !== undefined && url !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'has both "command" and "url"; use one (stdio or HTTP)',
      });
      return;
    }
    if (command === undefined && url === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'needs "command" (stdio) or "url" (HTTP)',
      });
      return;
    }

    const transport = url !== undefined ? "http" : "stdio";
    if (entry.type !== undefined) {
      const typeMatches =
        transport === "stdio"
          ? entry.type === "stdio"
          : entry.type === "http" || entry.type === "streamable-http";
      if (!typeMatches) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["type"],
          message:
            transport === "stdio"
              ? `type "${entry.type}" needs a "url"; a "command" entry uses type "stdio"`
              : 'type "stdio" needs a "command"; a "url" entry uses type "http" or "streamable-http"',
        });
      }
    }

    if (transport === "stdio") {
      if (entry.auth !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["auth"],
          message: 'auth is only allowed on HTTP servers with a "url"',
        });
      }
      return;
    }

    const parsed = url !== undefined ? parseHttpUrl(url) : undefined;
    if (parsed === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "url must be an http or https URL",
      });
      return;
    }
    if (
      entry.auth !== undefined &&
      parsed.protocol !== "https:" &&
      !LOOPBACK_HOSTS.has(parsed.hostname)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["auth"],
        message: "auth requires an https URL, or http on localhost, 127.0.0.1, or [::1]",
      });
    }
  });

/**
 * Shape of `mcp.json`: `{ $schema?, autoEnableCodemode?, mcpServers? }`. Unknown top-level keys
 * are kept, and entries stay `unknown` here because callers validate them one by one with
 * `mcpServerNameSchema` + `mcpServerEntrySchema` (so one bad entry never hides the others).
 */
export const mcpConfigFileSchema = z
  .object({
    $schema: z.string().optional(),
    autoEnableCodemode: z.boolean().optional(),
    mcpServers: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

export type McpServerName = z.infer<typeof mcpServerNameSchema>;
export type McpServerEntry = z.infer<typeof mcpServerEntrySchema>;
export type McpConfigFile = z.infer<typeof mcpConfigFileSchema>;

/** Format a Zod error's first issue as a short readable reason. */
export function mcpIssueReason(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return "invalid entry";
  if (issue.code === z.ZodIssueCode.custom || issue.path.length === 0) return issue.message;
  return `${issue.path.map((part) => String(part)).join(".")}: ${issue.message}`;
}

/**
 * Reason for a refused import (`mcp_servers_import_request`): every issue of the import schema,
 * because the request validates a whole `mcpServers` record and the first issue alone would hide
 * the other bad servers. Issues inside `servers` name their server and reason as
 * `name (reason)` — the same shape `importMcpServers` uses in the daemon — grouped per name;
 * any other issue (a malformed `replace`, a non-record `servers`) keeps its path.
 */
export function mcpImportIssuesReason(error: z.ZodError, rawServers?: unknown): string {
  const problems: Array<{ name?: string; reasons: string[] }> = [];
  const byName = new Map<string, { name: string; reasons: string[] }>();
  const nameProblem = (name: string): { name: string; reasons: string[] } => {
    let problem = byName.get(name);
    if (problem === undefined) {
      problem = { name, reasons: [] };
      byName.set(name, problem);
      problems.push(problem);
    }
    return problem;
  };
  for (const issue of error.issues) {
    const parts = issue.path.map((part) => String(part));
    if (parts[0] === "servers" && parts.length > 1) {
      const name = parts[1] ?? "";
      const field = parts.slice(2);
      // Custom issue messages of the mirror name their own field (`url`, `auth`, `type`, …).
      const reason =
        field.length === 0 || issue.code === z.ZodIssueCode.custom
          ? issue.message
          : `${field.join(".")}: ${issue.message}`;
      const problem = nameProblem(name);
      if (!problem.reasons.includes(reason)) problem.reasons.push(reason);
      continue;
    }
    const where = parts.join(".");
    problems.push({ reasons: [where === "" ? issue.message : `${where}: ${issue.message}`] });
  }
  // The record schema cannot report `-`/`_` collisions when another entry failed validation (the
  // error issues name only the invalid entries), so report them from the raw message as well.
  if (typeof rawServers === "object" && rawServers !== null && !Array.isArray(rawServers)) {
    const groups = new Map<string, string[]>();
    for (const name of Object.keys(rawServers)) {
      if (!mcpServerNameSchema.safeParse(name).success) continue;
      const key = mcpCollisionKey(name);
      groups.set(key, [...(groups.get(key) ?? []), name]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      for (const name of group) {
        const others = group.filter((other) => other !== name);
        const reason = `collides with ${others.map((other) => `"${other}"`).join(", ")}`;
        const problem = nameProblem(name);
        if (!problem.reasons.includes(reason)) problem.reasons.push(reason);
      }
    }
  }
  const list = problems
    .map((problem) =>
      problem.name === undefined
        ? (problem.reasons[0] ?? "")
        : `${problem.name} (${problem.reasons.join("; ")})`,
    )
    .join("; ");
  return problems.length > 0 && problems.every((problem) => problem.name !== undefined)
    ? `invalid entries: ${list}`
    : list;
}

/** `undefined` when the entry is valid, otherwise the first issue as a short readable reason. */
export function mcpServerEntryIssue(entry: unknown): string | undefined {
  const result = mcpServerEntrySchema.safeParse(entry);
  return result.success ? undefined : mcpIssueReason(result.error);
}

/** `undefined` when the name is valid, otherwise the first issue as a short readable reason. */
export function mcpServerNameIssue(name: unknown): string | undefined {
  const result = mcpServerNameSchema.safeParse(name);
  return result.success ? undefined : mcpIssueReason(result.error);
}
