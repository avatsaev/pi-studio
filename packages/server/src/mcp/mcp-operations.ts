import { createHash } from "node:crypto";

import {
  MCP_SERVERS_ERROR_CODES,
  mcpCollisionKey,
  mcpExposureSchema,
  mcpIssueReason,
  mcpServerEntrySchema,
  mcpServerNameIssue,
  type McpExposure,
  type McpKeepSecrets,
  type McpServerEntry,
} from "@av-pi-studio/protocol";

/**
 * Pure operations over the parsed `mcp.json` document
 * (swe/features/mcp-servers.md § Reading and writing `mcp.json` — "Operations (pure, over the
 * parsed doc)"). No I/O here: `mcp-config.ts` supplies the fresh read under the Pi-config lock
 * and the atomic write of the returned document.
 *
 * Every operation returns the new document (a shallow copy — untouched entries keep their
 * identity and key order) or a domain refusal `{ ok: false, error, message? }`. `error` uses the
 * known `mcp_servers_*` codes from the protocol mirror.
 */

/** Entry size cap for `save` (spec § Limits: "Entry > 64 KiB"). */
export const MAX_ENTRY_BYTES = 64 * 1024;
/** Import entry-count cap (spec § Limits: "import > 256 KiB or > 64 entries"). */
export const MAX_IMPORT_ENTRIES = 64;
/** Import serialized-size cap. */
export const MAX_IMPORT_BYTES = 256 * 1024;

/** The parsed `mcp.json` document: unknown top-level keys are kept verbatim. */
export type McpConfigDocument = Record<string, unknown>;
/** The `mcpServers` record of a document. */
export type McpServersRecord = Record<string, unknown>;

export type McpOperationRefusal = { ok: false; error: string; message?: string };
export type McpOperationSuccess = { ok: true; doc: McpConfigDocument };
export type McpOperationResult = McpOperationSuccess | McpOperationRefusal;

/** Keys of an entry the Zod mirror knows; every other key is kept from the stored entry on save. */
const MIRROR_ENTRY_KEYS: ReadonlySet<string> = new Set([
  "type",
  "command",
  "args",
  "env",
  "cwd",
  "url",
  "headers",
  "oauth",
  "auth",
  "enabled",
  "protocol",
  "description",
  "timeout",
  "exposure",
  "toolExposure",
]);

const {
  invalid,
  exists,
  notFound: not_found,
  stale,
  tooLarge: too_large,
} = MCP_SERVERS_ERROR_CODES;

/** A non-array JSON object. */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `mcpServers` of a parsed document; a document without it behaves as an empty record. */
export function serversOf(doc: McpConfigDocument): McpServersRecord {
  return isJsonObject(doc.mcpServers) ? doc.mcpServers : {};
}

/**
 * Canonical JSON: keys sorted recursively, no whitespace. Arrays keep their order.
 * `undefined` object properties are omitted (as `JSON.stringify` does), `undefined` array items
 * become `null`.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value ?? null) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .toSorted();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
}

/** sha256 hex of the entry's canonical JSON (keys sorted recursively, no whitespace). */
export function entryHash(entry: unknown): string {
  return createHash("sha256").update(canonicalJson(entry)).digest("hex");
}

function byteLength(value: unknown): number {
  const serialized = JSON.stringify(value);
  return Buffer.byteLength(serialized ?? "null", "utf8");
}

/**
 * The stored key matching `name`: the exact key when present, else the first key with the same
 * collision key (`-` and `_` are equivalent in Pi's tool namespaces).
 */
export function findByCollisionKey(servers: McpServersRecord, name: string): string | undefined {
  if (Object.hasOwn(servers, name)) return name;
  const wanted = mcpCollisionKey(name);
  return Object.keys(servers).find((key) => mcpCollisionKey(key) === wanted);
}

function withServers(doc: McpConfigDocument, servers: McpServersRecord): McpConfigDocument {
  return { ...doc, mcpServers: servers };
}

// ---------------------------------------------------------------------------
// save
// ---------------------------------------------------------------------------

export interface SaveMcpServerInput {
  name: string;
  mode: "add" | "replace";
  /** The entry in Pi's own `mcp.json` shape (validated here by the shared Zod mirror). */
  entry: unknown;
  /** Required for `replace`: sha256 of the stored entry the client saw. */
  expectedHash?: string;
  /** Stored secret keys the form left untyped; their values come from the stored entry. */
  keepSecrets?: McpKeepSecrets;
}

/** Copy unknown keys and `oauth` (D10/P2); compatible stored `type` is restored after secrets merge. */
function preserveUneditedKeys(
  input: Record<string, unknown>,
  existing: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...input };
  for (const [key, value] of Object.entries(existing)) {
    if (!MIRROR_ENTRY_KEYS.has(key)) next[key] = value;
  }
  if (Object.hasOwn(existing, "oauth") && existing.oauth !== undefined) next.oauth = existing.oauth;
  return next;
}

function keepStoredSecrets(
  next: Record<string, unknown>,
  existing: Record<string, unknown>,
  keepSecrets: McpKeepSecrets | undefined,
): McpOperationRefusal | undefined {
  if (keepSecrets === undefined) return undefined;
  for (const field of ["env", "headers"] as const) {
    const keys = keepSecrets[field];
    if (keys === undefined || keys.length === 0) continue;
    const stored = existing[field];
    const merged: Record<string, unknown> = isJsonObject(next[field]) ? { ...next[field] } : {};
    for (const key of keys) {
      if (!isJsonObject(stored) || !Object.hasOwn(stored, key)) {
        return {
          ok: false,
          error: invalid,
          message: `keepSecrets.${field} names "${key}", which the stored entry does not have`,
        };
      }
      merged[key] = stored[key];
    }
    next[field] = merged;
  }
  return undefined;
}

/**
 * `save`: `add` refuses a colliding name with `exists`; `replace` checks the stored entry's hash
 * (`stale`) and keeps the stored entry's `oauth`, mirror-unknown keys, an omitted compatible
 * `type`, and `keepSecrets` values.
 * Names are immutable (D22) — a collision-different `replace` overwrites the stored key.
 */
export function saveMcpServer(
  doc: McpConfigDocument,
  input: SaveMcpServerInput,
): McpOperationResult {
  const nameIssue = mcpServerNameIssue(input.name);
  if (nameIssue !== undefined) return { ok: false, error: invalid, message: nameIssue };

  const parsed = mcpServerEntrySchema.safeParse(input.entry);
  if (!parsed.success) {
    return { ok: false, error: invalid, message: mcpIssueReason(parsed.error) };
  }
  if (byteLength(parsed.data) > MAX_ENTRY_BYTES) {
    return {
      ok: false,
      error: too_large,
      message: `entry exceeds ${MAX_ENTRY_BYTES} bytes`,
    };
  }

  const servers = serversOf(doc);
  const existingName = findByCollisionKey(servers, input.name);

  if (input.mode === "add") {
    if (existingName !== undefined) {
      return {
        ok: false,
        error: exists,
        message: `a server named "${existingName}" already exists`,
      };
    }
    return {
      ok: true,
      doc: withServers(doc, { ...servers, [input.name]: parsed.data }),
    };
  }

  if (existingName === undefined) {
    return { ok: false, error: not_found, message: `no server named "${input.name}"` };
  }
  const existing = servers[existingName];
  if (input.expectedHash === undefined) {
    return { ok: false, error: invalid, message: "replace requires expectedHash" };
  }
  if (entryHash(existing) !== input.expectedHash) {
    return {
      ok: false,
      error: stale,
      message: `"${existingName}" changed on disk since it was listed`,
    };
  }

  const existingRecord = isJsonObject(existing) ? existing : {};
  const nextEntry = preserveUneditedKeys(parsed.data, existingRecord);
  const kept = keepStoredSecrets(nextEntry, existingRecord, input.keepSecrets);
  if (kept !== undefined) return kept;
  // The form does not edit `type`. Preserve it only when it still describes the complete
  // merged entry; a transport switch must not carry an incompatible discriminator forward.
  if (!Object.hasOwn(nextEntry, "type") && existingRecord.type !== undefined) {
    const withStoredType = { ...nextEntry, type: existingRecord.type };
    if (mcpServerEntrySchema.safeParse(withStoredType).success)
      nextEntry.type = existingRecord.type;
  }

  const finalEntry = mcpServerEntrySchema.safeParse(nextEntry);
  if (!finalEntry.success) {
    return { ok: false, error: invalid, message: mcpIssueReason(finalEntry.error) };
  }

  return {
    ok: true,
    doc: withServers(doc, { ...servers, [existingName]: finalEntry.data }),
  };
}

// ---------------------------------------------------------------------------
// patch
// ---------------------------------------------------------------------------

export interface PatchMcpServerInput {
  name: string;
  expectedHash: string;
  enabled?: boolean;
  /** `null` resets to Pi's default (removes the key). */
  exposure?: McpExposure | null;
}

/**
 * `patch`: toggles `enabled` and/or `exposure` on one entry. `enabled: true` deletes the key
 * (Pi's default), `exposure: null` deletes the key; the stored hash must match (`stale`).
 */
export function patchMcpServer(
  doc: McpConfigDocument,
  input: PatchMcpServerInput,
): McpOperationResult {
  const nameIssue = mcpServerNameIssue(input.name);
  if (nameIssue !== undefined) return { ok: false, error: invalid, message: nameIssue };

  if (input.exposure !== undefined && input.exposure !== null) {
    const parsedExposure = mcpExposureSchema.safeParse(input.exposure);
    if (!parsedExposure.success) {
      return { ok: false, error: invalid, message: mcpIssueReason(parsedExposure.error) };
    }
  }

  const servers = serversOf(doc);
  const existingName = findByCollisionKey(servers, input.name);
  if (existingName === undefined) {
    return { ok: false, error: not_found, message: `no server named "${input.name}"` };
  }
  const existing = servers[existingName];
  if (entryHash(existing) !== input.expectedHash) {
    return {
      ok: false,
      error: stale,
      message: `"${existingName}" changed on disk since it was listed`,
    };
  }
  if (!isJsonObject(existing)) {
    return { ok: false, error: invalid, message: "the stored entry is not an object" };
  }

  const nextEntry: Record<string, unknown> = { ...existing };
  if (input.enabled === true) delete nextEntry.enabled;
  else if (input.enabled === false) nextEntry.enabled = false;

  if (input.exposure === null) delete nextEntry.exposure;
  else if (input.exposure !== undefined) nextEntry.exposure = input.exposure;

  const finalEntry = mcpServerEntrySchema.safeParse(nextEntry);
  if (!finalEntry.success) {
    return { ok: false, error: invalid, message: mcpIssueReason(finalEntry.error) };
  }

  return {
    ok: true,
    doc: withServers(doc, { ...servers, [existingName]: finalEntry.data }),
  };
}

// ---------------------------------------------------------------------------
// remove
// ---------------------------------------------------------------------------

export interface RemoveMcpServerInput {
  name: string;
  expectedHash: string;
}

/**
 * `remove`: hash check only, then deletes the entry. `pi mcp logout` (the sign-out half) belongs
 * to the service, outside the pure operation and outside the lock. An invalid hand-written name
 * is not rejected here: such rows are removable (`valid:false`).
 */
export function removeMcpServer(
  doc: McpConfigDocument,
  input: RemoveMcpServerInput,
): McpOperationResult {
  const servers = serversOf(doc);
  const existingName = findByCollisionKey(servers, input.name);
  if (existingName === undefined) {
    return { ok: false, error: not_found, message: `no server named "${input.name}"` };
  }
  if (entryHash(servers[existingName]) !== input.expectedHash) {
    return {
      ok: false,
      error: stale,
      message: `"${existingName}" changed on disk since it was listed`,
    };
  }
  const nextServers: McpServersRecord = { ...servers };
  delete nextServers[existingName];
  return { ok: true, doc: withServers(doc, nextServers) };
}

// ---------------------------------------------------------------------------
// import
// ---------------------------------------------------------------------------

export interface ImportMcpServersInput {
  /** Servers to write, keyed by name, in Pi's own `mcp.json` shape. */
  servers: Record<string, unknown>;
  /** Expected hashes of the existing entries this import replaces, keyed by their stored name. */
  replace: Record<string, string>;
}

/**
 * `import`: all-or-nothing wholesale replace. Caps: 64 entries and 256 KiB serialized. Every
 * name and entry must pass the mirror; a name already on disk must be in `replace` (`exists`)
 * with a matching hash (`stale`). Replaced entries are replaced wholesale — no `oauth`, unknown
 * keys or secrets of the stored entry survive.
 */
export function importMcpServers(
  doc: McpConfigDocument,
  input: ImportMcpServersInput,
): McpOperationResult {
  if (!isJsonObject(input.servers)) {
    return { ok: false, error: invalid, message: "servers must be an object" };
  }
  const imported = input.servers;
  const names = Object.keys(imported);
  if (names.length > MAX_IMPORT_ENTRIES) {
    return {
      ok: false,
      error: too_large,
      message: `import has ${names.length} entries; the limit is ${MAX_IMPORT_ENTRIES}`,
    };
  }
  if (byteLength(imported) > MAX_IMPORT_BYTES) {
    return {
      ok: false,
      error: too_large,
      message: `import exceeds ${MAX_IMPORT_BYTES} bytes`,
    };
  }

  const problems: string[] = [];
  const parsedEntries: Record<string, McpServerEntry> = {};
  const collisionGroups = new Map<string, string[]>();
  for (const name of names) {
    const nameIssue = mcpServerNameIssue(name);
    if (nameIssue !== undefined) {
      problems.push(`${name} (${nameIssue})`);
      continue;
    }
    const collisionKey = mcpCollisionKey(name);
    collisionGroups.set(collisionKey, [...(collisionGroups.get(collisionKey) ?? []), name]);

    const parsed = mcpServerEntrySchema.safeParse(imported[name]);
    if (!parsed.success) {
      problems.push(`${name} (${mcpIssueReason(parsed.error)})`);
      continue;
    }
    parsedEntries[name] = parsed.data;
  }
  // Collisions are reported for every name, even when one of the entries also fails the mirror.
  for (const group of collisionGroups.values()) {
    if (group.length < 2) continue;
    for (const name of group) {
      const others = group.filter((other) => other !== name);
      problems.push(`${name} collides with ${others.join(", ")}`);
    }
  }
  if (problems.length > 0) {
    return { ok: false, error: invalid, message: `invalid entries: ${problems.join("; ")}` };
  }

  const servers = serversOf(doc);
  const replace = isJsonObject(input.replace) ? input.replace : {};

  // Validate every name before touching anything (all-or-nothing), naming every conflict.
  const replacements: Array<{ name: string; existingName: string }> = [];
  const existsConflicts: string[] = [];
  const staleConflicts: string[] = [];
  for (const name of names) {
    const existingName = findByCollisionKey(servers, name);
    if (existingName === undefined) continue;
    const expected =
      typeof replace[existingName] === "string"
        ? replace[existingName]
        : typeof replace[name] === "string"
          ? replace[name]
          : undefined;
    if (expected === undefined) {
      if (!existsConflicts.includes(existingName)) existsConflicts.push(existingName);
      continue;
    }
    if (entryHash(servers[existingName]) !== expected) {
      if (!staleConflicts.includes(existingName)) staleConflicts.push(existingName);
      continue;
    }
    replacements.push({ name, existingName });
  }
  if (existsConflicts.length > 0) {
    const conflicts = [
      ...existsConflicts.map(
        (name) => `a server named "${name}" already exists; include it in replace`,
      ),
      ...staleConflicts.map((name) => `"${name}" changed on disk since it was listed`),
    ];
    return { ok: false, error: exists, message: conflicts.join("; ") };
  }
  if (staleConflicts.length > 0) {
    return {
      ok: false,
      error: stale,
      message: staleConflicts
        .map((name) => `"${name}" changed on disk since it was listed`)
        .join("; "),
    };
  }

  const nextServers: McpServersRecord = { ...servers };
  const replacedNames = new Set<string>();
  for (const { name, existingName } of replacements) {
    replacedNames.add(name);
    if (existingName !== name) delete nextServers[existingName];
    nextServers[name] = parsedEntries[name];
  }
  for (const name of names) {
    if (!replacedNames.has(name)) nextServers[name] = parsedEntries[name];
  }
  return { ok: true, doc: withServers(doc, nextServers) };
}

// ---------------------------------------------------------------------------
// setOptions
// ---------------------------------------------------------------------------

/** `setOptions`: `null` removes `autoEnableCodemode`; a boolean sets it. */
export function setMcpOptions(
  doc: McpConfigDocument,
  autoEnableCodemode: boolean | null,
): McpOperationResult {
  if (autoEnableCodemode !== null && typeof autoEnableCodemode !== "boolean") {
    return { ok: false, error: invalid, message: "autoEnableCodemode must be a boolean or null" };
  }
  const next: McpConfigDocument = { ...doc };
  if (autoEnableCodemode === null) delete next.autoEnableCodemode;
  else next.autoEnableCodemode = autoEnableCodemode;
  return { ok: true, doc: next };
}
