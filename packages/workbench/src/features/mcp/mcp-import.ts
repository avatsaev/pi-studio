/**
 * Paste-JSON import of MCP servers (swe/features/mcp-servers.md § Panel "Paste JSON", D11):
 * parse a pasted object with `mcpServers` (a bare name → entry map is accepted too), validate
 * every entry and name with the shared Zod mirror, classify each against the current list as
 * new, replaces existing (opt-in per row, carrying the existing `entryHash`) or invalid with a
 * reason, and build the one `mcp_servers_import_request` payload from the user's choices.
 *
 * Pure — no React, no store access — so every branch is covered by node tests (this package's
 * no-jsdom testing convention, AGENTS.md § "Framework-free testing convention: no jsdom").
 */

import {
  mcpCollisionKey,
  mcpServerEntryIssue,
  mcpServerEntrySchema,
  mcpServerNameIssue,
  type McpServerEntry,
} from "@av-pi-studio/protocol";

export type McpImportFormat = "config" | "map";

export type McpImportRowStatus = "new" | "replaces" | "invalid";

export interface McpImportRow {
  /** The server name as pasted. */
  name: string;
  status: McpImportRowStatus;
  /** The mirror-validated entry; present on `new` and `replaces` rows. */
  entry?: McpServerEntry;
  /** On `replaces`: the listed server's name (can differ from `name` by `-`/`_`). */
  existingName?: string;
  /** On `replaces`: the listed server's current `entryHash` for the request's `replace` map. */
  existingEntryHash?: string;
  /** On `invalid`: the mirror's reason (or the collision / disjoint name reason). */
  invalidReason?: string;
  /**
   * On `replaces`: the user opted in to replacing the existing server; false by default.
   * New rows are always sent; invalid rows are never sent.
   */
  replace: boolean;
}

/** The listed rows the preview compares against. */
export interface McpExistingRef {
  name: string;
  entryHash: string;
}

export type McpParsedImportText =
  | { ok: true; format: McpImportFormat; servers: Record<string, unknown> }
  | { ok: false; error: string };

export type McpImportResult =
  | { ok: true; format: McpImportFormat; rows: McpImportRow[] }
  | { ok: false; error: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses pasted JSON text. An object with a top-level `mcpServers` property is a whole
 * Claude/Cursor-style config (other top-level keys are ignored); any other object is a bare
 * `name → entry` map. The entries themselves stay `unknown` for the per-row validation.
 */
export function parseMcpImportText(text: string): McpParsedImportText {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, error: `Pasted text is not valid JSON: ${detail}` };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: "Pasted JSON must be an object." };
  }
  if (Object.hasOwn(parsed, "mcpServers")) {
    const servers = parsed.mcpServers;
    if (!isPlainObject(servers)) {
      return { ok: false, error: '"mcpServers" must be an object.' };
    }
    return { ok: true, format: "config", servers };
  }
  return { ok: true, format: "map", servers: parsed };
}

function findExisting(
  existing: readonly McpExistingRef[],
  name: string,
): McpExistingRef | undefined {
  const exact = existing.find((candidate) => candidate.name === name);
  if (exact !== undefined) return exact;
  const key = mcpCollisionKey(name);
  return existing.find((candidate) => mcpCollisionKey(candidate.name) === key);
}

/**
 * One preview row per pasted server, in pasted order. A row is `invalid` when its name or entry
 * fails the mirror, or when two pasted names collide under Pi's `-`/`_` rule (the daemon refuses
 * such an import as a whole); otherwise it is `replaces` when a listed server matches its name
 * (exact or collision key) and `new` when it does not. Existing rows start opted out.
 */
export function previewMcpImport(
  servers: Record<string, unknown>,
  existing: readonly McpExistingRef[] = [],
): McpImportRow[] {
  const entries = Object.entries(servers);

  const groups = new Map<string, string[]>();
  for (const [name] of entries) {
    if (mcpServerNameIssue(name) !== undefined) continue;
    const key = mcpCollisionKey(name);
    groups.set(key, [...(groups.get(key) ?? []), name]);
  }

  return entries.map(([name, raw]): McpImportRow => {
    const nameIssue = mcpServerNameIssue(name);
    if (nameIssue !== undefined) {
      return {
        name,
        status: "invalid",
        invalidReason: `name: ${nameIssue}`,
        replace: false,
      };
    }
    const others = (groups.get(mcpCollisionKey(name)) ?? []).filter((other) => other !== name);
    if (others.length > 0) {
      return {
        name,
        status: "invalid",
        invalidReason: `collides with ${others.map((other) => `"${other}"`).join(", ")}`,
        replace: false,
      };
    }
    const entryIssue = mcpServerEntryIssue(raw);
    if (entryIssue !== undefined) {
      return { name, status: "invalid", invalidReason: entryIssue, replace: false };
    }
    const entry = mcpServerEntrySchema.parse(raw);
    const match = findExisting(existing, name);
    if (match !== undefined) {
      return {
        name,
        status: "replaces",
        entry,
        existingName: match.name,
        existingEntryHash: match.entryHash,
        replace: false,
      };
    }
    return { name, status: "new", entry, replace: false };
  });
}

/** Parse and preview in one step (the dialog's first parse of a paste). */
export function parseMcpImport(
  text: string,
  existing: readonly McpExistingRef[] = [],
): McpImportResult {
  return reparseMcpImport(text, existing, []);
}

/**
 * The fields of `mcp_servers_import_request` minus the envelope, as the SDK's
 * `importMcpServers` takes them. The index signature matches the wire schema's
 * `.passthrough()` (an `Omit` of a passthrough type collapses to its index signature and
 * loses the named fields).
 */
export interface McpImportRequestPayload {
  [key: string]: unknown;
  servers: Record<string, McpServerEntry>;
  replace: Record<string, string>;
}

/**
 * The single `import` request from the preview rows and the user's per-row choices: every new
 * row, plus every `replaces` row opted in (carrying its existing hash); invalid and un-opted
 * `replaces` rows are excluded. The daemon writes all included entries in one write.
 */
export function buildMcpImportRequest(rows: readonly McpImportRow[]): McpImportRequestPayload {
  const servers: Record<string, McpServerEntry> = {};
  const replace: Record<string, string> = {};
  for (const row of rows) {
    if (row.status === "invalid" || row.entry === undefined) continue;
    if (row.status === "replaces") {
      if (!row.replace) continue;
      if (row.existingName === undefined || row.existingEntryHash === undefined) continue;
      servers[row.name] = row.entry;
      replace[row.existingName] = row.existingEntryHash;
      continue;
    }
    servers[row.name] = row.entry;
  }
  return { servers, replace };
}

/** True when at least one row would be sent (Import stays enabled). */
export function hasMcpImportEntries(rows: readonly McpImportRow[]): boolean {
  return Object.keys(buildMcpImportRequest(rows).servers).length > 0;
}

/**
 * The Paste-JSON textarea prefill for an invalid row's "Replace via Paste JSON": the server's
 * name is already in place as written; its body is left empty for the paste, because a stored
 * entry's secrets never crossed the wire and cannot be reconstructed into the text. An empty
 * body previews as invalid ("needs command or url") until the user completes it.
 */
export function mcpImportReplacePrefill(name: string): string {
  return JSON.stringify({ mcpServers: { [name]: {} } }, null, 2);
}

/**
 * Re-parse edited textarea text while keeping the user's per-row Replace opt-ins: a row whose
 * pasted name still parses as `replaces` keeps its tick, a row that became invalid or was
 * removed does not carry a stale opt-in into a different row.
 */
export function reparseMcpImport(
  text: string,
  existing: readonly McpExistingRef[],
  previous: readonly McpImportRow[],
): McpImportResult {
  const parsed = parseMcpImportText(text);
  if (!parsed.ok) return parsed;
  const rows = previewMcpImport(parsed.servers, existing);
  const optedIn = new Set(
    previous.filter((row) => row.replace).map((row) => `${row.status}:${row.name}`),
  );
  return {
    ok: true,
    format: parsed.format,
    rows: rows.map((row) =>
      optedIn.has(`${row.status}:${row.name}`) ? { ...row, replace: true } : row,
    ),
  };
}

/** Human label for a preview row's status. */
export function mcpImportStatusLabel(row: McpImportRow): string {
  switch (row.status) {
    case "new":
      return "New";
    case "replaces":
      return row.existingName === undefined || row.existingName === row.name
        ? "Replaces existing"
        : `Replaces existing "${row.existingName}"`;
    case "invalid":
      return "Invalid";
  }
}
