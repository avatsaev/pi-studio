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
 * (transport selection, `type` consistency, `auth` restrictions) are checked in `superRefine`.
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

const mcpOAuthSchema = z
  .object({}, { errorMap: () => ({ message: "must be an object" }) })
  .passthrough();

const stringRecordSchema = z.record(z.string(), z.string());

/** Loopback hostnames allowed to carry `auth` over `http:` (Pi's exact list). */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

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
    headers: stringRecordSchema.optional(),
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
