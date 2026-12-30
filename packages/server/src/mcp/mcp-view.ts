import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  mcpEntryExposureSchema,
  mcpServerEntryIssue,
  mcpServerNameIssue,
  type McpEntryExposure,
  type McpServerView,
  type SecretView,
} from "@av-pi-studio/protocol";

import { entryHash, isJsonObject, type McpConfigDocument } from "./mcp-operations.js";

export { entryHash };

/**
 * Views of `mcp.json` for the panel (swe/features/mcp-servers.md § Secret display, D7):
 * `env`/`headers` values cross the wire only as references (`${NAME}`, `Word ${NAME}`,
 * `!command`), everything else is `{ kind: "set" }`; `oauth` values are never sent (only
 * `hasOAuthClient`). Unknown entry keys are never copied into a view.
 */

/** Exactly `${NAME}`. */
const ENV_REFERENCE = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
/** One word, one space, then `${NAME}` (e.g. `Bearer ${TOKEN}`). */
const WORD_REFERENCE = /^\S+ \$\{[A-Za-z_][A-Za-z0-9_]*\}$/;

/**
 * Secret display (D7): `{ kind: "reference", value }` only for an exact `${NAME}`, a single word
 * followed by one space and `${NAME}`, or a value starting with `!` (a command); every other
 * value — including empty strings and anything that could be a literal secret — is `{ kind: "set" }`.
 */
export function secretView(value: unknown): SecretView {
  if (
    typeof value === "string" &&
    (ENV_REFERENCE.test(value) || WORD_REFERENCE.test(value) || value.startsWith("!"))
  ) {
    return { kind: "reference", value };
  }
  return { kind: "set" };
}

function secretMap(value: unknown): Record<string, SecretView> | undefined {
  if (!isJsonObject(value)) return undefined;
  const out: Record<string, SecretView> = {};
  for (const [key, raw] of Object.entries(value)) out[key] = secretView(raw);
  return out;
}

function transportOf(entry: Record<string, unknown>): "stdio" | "http" {
  if (entry.type === "http" || entry.type === "streamable-http") return "http";
  if (typeof entry.url === "string" && entry.command === undefined) return "http";
  return "stdio";
}

function validExposures(value: unknown): Record<string, McpEntryExposure> | undefined {
  if (!isJsonObject(value)) return undefined;
  const out: Record<string, McpEntryExposure> = {};
  for (const [key, raw] of Object.entries(value)) {
    const parsed = mcpEntryExposureSchema.safeParse(raw);
    if (!parsed.success) return undefined;
    out[key] = parsed.data;
  }
  return out;
}

/**
 * One entry as a `McpServerView`. Hand-written entries the mirror rejects are still listed
 * (`valid: false`, `invalidReason`); only fields whose shape fits the wire schema are copied, so
 * a broken entry can never make the list answer unparsable.
 */
export function serverView(name: string, raw: unknown): McpServerView {
  const entry = isJsonObject(raw) ? raw : {};
  const reason = mcpServerNameIssue(name) ?? mcpServerEntryIssue(raw);
  const row: McpServerView = {
    name,
    entryHash: entryHash(raw),
    transport: transportOf(entry),
    valid: reason === undefined,
    enabled: entry.enabled !== false,
  };
  if (reason !== undefined) row.invalidReason = reason;

  if (typeof entry.exposure === "string") {
    const parsed = mcpEntryExposureSchema.safeParse(entry.exposure);
    if (parsed.success) row.exposure = parsed.data;
  }
  const toolExposure = validExposures(entry.toolExposure);
  if (toolExposure !== undefined) row.toolExposure = toolExposure;
  if (typeof entry.description === "string") row.description = entry.description;
  if (typeof entry.timeout === "number" && Number.isFinite(entry.timeout)) {
    row.timeout = entry.timeout;
  }
  if (typeof entry.protocol === "string") row.protocol = entry.protocol;

  // stdio fields
  if (typeof entry.command === "string") row.command = entry.command;
  if (Array.isArray(entry.args) && entry.args.every((arg) => typeof arg === "string")) {
    row.args = [...entry.args];
  }
  if (typeof entry.cwd === "string") row.cwd = entry.cwd;
  const env = secretMap(entry.env);
  if (env !== undefined) row.env = env;

  // streamable HTTP fields; `oauth` values never leave the daemon
  if (typeof entry.url === "string") row.url = entry.url;
  const headers = secretMap(entry.headers);
  if (headers !== undefined) row.headers = headers;
  if (isJsonObject(entry.auth) && typeof entry.auth.provider === "string") {
    row.authProvider = entry.auth.provider;
  }
  if (isJsonObject(entry.oauth)) row.hasOAuthClient = true;

  return row;
}

/** Every `mcpServers` entry of a parsed document as a view, invalid entries included. */
export function view(doc: McpConfigDocument): McpServerView[] {
  const servers = isJsonObject(doc.mcpServers) ? doc.mcpServers : {};
  return Object.entries(servers).map(([name, raw]) => serverView(name, raw));
}

/**
 * Whether Pi's global settings disable the built-in MCP extension: `<agentDir>/settings.json`
 * parses and its `extensions` array contains `-builtin:mcp` (D20). An unreadable or missing
 * settings file is `false`.
 */
export async function builtinDisabled(agentDir: string): Promise<boolean> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(join(agentDir, "settings.json"), "utf8"));
  } catch {
    return false;
  }
  if (!isJsonObject(raw) || !Array.isArray(raw.extensions)) return false;
  return raw.extensions.includes("-builtin:mcp");
}
