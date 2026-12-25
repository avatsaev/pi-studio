import { randomBytes } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readFile,
  readlink,
  realpath,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

import {
  MCP_SERVERS_ERROR_CODES,
  mcpServerEntrySchema,
  mcpServerNameSchema,
} from "@av-pi-studio/protocol";

import type { LimitFunction } from "../util/concurrency.js";
import { isJsonObject, type McpConfigDocument, type McpOperationResult } from "./mcp-operations.js";

/**
 * Reader and atomic writer for Pi's global `<agentDir>/mcp.json`
 * (swe/features/mcp-servers.md § Reading and writing `mcp.json`, D12/D14/D19).
 *
 * Pi has no config API, so the daemon is the writer: every write is a fresh read-modify-write of
 * one target entry under the daemon-wide Pi-config lock (`piPackagesLock`, injected as a
 * `LimitFunction`), then a temp file in the same directory (mode 0600), fsync and rename. A
 * missing file reads as an empty document; a damaged one (`config_unreadable`) is **never**
 * written — D14: not rewritten, not set aside, bytes unchanged.
 */

/** Indentation detected from an existing file: a space count or one tab. Default 2. */
export type McpConfigIndent = number | "\t";

export type McpConfigReadResult =
  | { ok: true; doc: McpConfigDocument; indent: McpConfigIndent; missing: boolean }
  | { ok: false; error: typeof MCP_SERVERS_ERROR_CODES.configUnreadable; message: string };

/** Default indentation for a new file (spec pseudocode: `detectIndent(bytes) ?? 2`). */
export const DEFAULT_INDENT = 2;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Describes a `JSON.parse` failure without any of the file's text: V8's message quotes the source
 * around the fault (`Unexpected token 'g', ..."H_TOKEN": ghp_…"... is not valid JSON`) and
 * `mcp.json` holds secrets (D7). Only the position V8 reports is kept; otherwise a fixed text.
 */
function positionSuffix(message: string): string {
  const lineColumn = /\(line (\d+) column (\d+)\)/.exec(message);
  if (lineColumn !== null) return ` at line ${lineColumn[1]}, column ${lineColumn[2]}`;
  const position = /\bat position (\d+)\b/.exec(message);
  if (position !== null) return ` at position ${position[1]}`;
  return "";
}

function jsonSyntaxErrorText(message: string): string {
  const suffix = positionSuffix(message);
  return suffix.length > 0 ? `invalid JSON${suffix}` : "invalid JSON";
}

/**
 * Pi's own rule messages (not JSON-parser errors) after `<path>: `. Everything else is treated as a
 * parse error whose wording differs by engine (Node/V8, Bun, …) and may quote the file's text, so
 * only these allowlisted forms pass through; any other text becomes `invalid JSON`.
 */
function isPiMcpConfigRuleMessage(rest: string): boolean {
  return (
    rest === 'expected an object with an "mcpServers" object' ||
    rest === "autoEnableCodemode must be a boolean" ||
    /^server "[^"\r\n]*"(?:: | |$)/.test(rest) ||
    /^invalid server name "[^"\r\n]*" \(use letters, digits, "_" and "-"\)$/.test(rest)
  );
}

/**
 * Sanitises a message Pi forwards in `configErrors` (`<path>: <detail>`, D7). Only Pi's own rule
 * messages (`expected an object …`, `autoEnableCodemode must be …`, `server "…" …`, invalid server
 * name …) are kept;
 * every engine-specific parse error (V8's `Unexpected token …`, Bun's `JSON Parse error: …`) is
 * reduced to `<path>: invalid JSON` (with a numeric position when the message carries one), so the
 * file's source and its secrets never reach a client.
 */
export function redactJsonSyntaxError(message: string): string {
  const separator = message.indexOf(": ");
  if (separator <= 0) return "invalid JSON";
  const path = message.slice(0, separator);
  const rest = message.slice(separator + 2);
  if (isPiMcpConfigRuleMessage(rest)) return `${path}: ${rest}`;
  return `${path}: invalid JSON${positionSuffix(rest)}`;
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

/**
 * Detect the indentation of a pretty-printed JSON document from its first indented line
 * (default {@link DEFAULT_INDENT} when the text is minified or one line).
 */
export function detectIndent(text: string): McpConfigIndent | undefined {
  const match = /\n([ \t]+)(?=\S)/.exec(text);
  if (match === null) return undefined;
  const whitespace = match[1] ?? "";
  if (whitespace.startsWith("\t")) return "\t";
  return whitespace.length > 0 ? whitespace.length : undefined;
}

/**
 * Read and parse `configPath`.
 *
 * - missing file → `{ doc: { mcpServers: {} }, indent: 2, missing: true }`
 * - unparseable JSON, a non-object root, or an `mcpServers` that is not an object →
 *   `{ ok: false, error: "config_unreadable", message }`
 */
export async function readMcpConfig(configPath: string): Promise<McpConfigReadResult> {
  let text: string;
  try {
    text = await readFile(configPath, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return { ok: true, doc: { mcpServers: {} }, indent: DEFAULT_INDENT, missing: true };
    }
    return {
      ok: false,
      error: MCP_SERVERS_ERROR_CODES.configUnreadable,
      message: `cannot read mcp.json: ${errorMessage(error)}`,
    };
  }

  let raw: unknown;
  try {
    // Pi strips a UTF-8 byte-order mark before parsing (`stripBom`), so a file it loads must be a
    // file the panel lists and writes too.
    raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (error) {
    return {
      ok: false,
      error: MCP_SERVERS_ERROR_CODES.configUnreadable,
      message: jsonSyntaxErrorText(errorMessage(error)),
    };
  }

  if (!isJsonObject(raw)) {
    return {
      ok: false,
      error: MCP_SERVERS_ERROR_CODES.configUnreadable,
      message: "the configuration root must be a JSON object",
    };
  }
  if (raw.mcpServers !== undefined && !isJsonObject(raw.mcpServers)) {
    return {
      ok: false,
      error: MCP_SERVERS_ERROR_CODES.configUnreadable,
      message: '"mcpServers" must be a JSON object',
    };
  }

  return {
    ok: true,
    doc: raw,
    indent: detectIndent(text) ?? DEFAULT_INDENT,
    missing: false,
  };
}

/** Serialize a document with the detected indentation and a trailing newline. */
export function serializeMcpConfig(
  doc: McpConfigDocument,
  indent: McpConfigIndent = DEFAULT_INDENT,
): string {
  return `${JSON.stringify(doc, null, indent)}\n`;
}

/**
 * The path a write lands on: `configPath` itself, or the file a symlink at `configPath` points
 * at — Pi's own writer follows the link, and a rename over the link path would replace the link
 * with a regular file (a dotfiles link would silently diverge). A missing or dangling link is
 * resolved through `readlink` so the first write creates the target, not a regular file at the link.
 */
async function resolveWriteTarget(configPath: string, depth = 0): Promise<string> {
  try {
    return await realpath(configPath);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) return configPath;
  }
  try {
    const info = await lstat(configPath);
    if (!info.isSymbolicLink() || depth >= 40) return configPath;
    const link = await readlink(configPath);
    return resolveWriteTarget(resolve(dirname(configPath), link), depth + 1);
  } catch {
    return configPath;
  }
}

/**
 * Atomic, owner-only (0600) write: a temp file in the same directory as the target, fsync, rename
 * over the target; creates the directory if missing. A symlinked `configPath` is followed so the
 * link survives and its target receives the content. Throws on failure (the caller maps that to
 * `write_failed`); the target file is untouched and no temp file is left behind.
 */
export async function writeMcpConfigAtomic(
  configPath: string,
  doc: McpConfigDocument,
  indent: McpConfigIndent = DEFAULT_INDENT,
): Promise<void> {
  const target = await resolveWriteTarget(configPath);
  const dir = dirname(target);
  await mkdir(dir, { recursive: true });
  const tmp = join(
    dir,
    `.${basename(target)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    const handle = await open(tmp, "w", 0o600);
    try {
      await handle.writeFile(serializeMcpConfig(doc, indent), "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, target);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

/**
 * Run one write operation under the injected Pi-config lock:
 *
 * 1. fresh read under the lock (D19 — a hand edit of another entry is never lost);
 * 2. the pure operation (`mcp-operations.ts`) returns the new document or a refusal;
 * 3. on success, atomic write with the file's indentation.
 *
 * A damaged file short-circuits before the operation runs, so its bytes stay unchanged (D14).
 */
export async function mutateMcpConfig(
  configPath: string,
  lock: LimitFunction,
  op: (doc: McpConfigDocument) => McpOperationResult,
): Promise<McpOperationResult> {
  return lock(async () => {
    const read = await readMcpConfig(configPath);
    if (!read.ok) return { ok: false, error: read.error, message: read.message };

    const result = op(read.doc);
    if (!result.ok) return result;

    try {
      await writeMcpConfigAtomic(configPath, result.doc, read.indent);
    } catch (error) {
      return {
        ok: false,
        error: MCP_SERVERS_ERROR_CODES.writeFailed,
        message: `cannot write mcp.json: ${errorMessage(error)}`,
      };
    }
    return result;
  });
}

/**
 * Fingerprint of `mcp.json` for reload decisions (P3): `"ino:mtimeMs:size"`, or `"missing"` when
 * the file cannot be stat'ed.
 */
export async function fingerprint(configPath: string): Promise<string> {
  try {
    const info = await stat(configPath);
    return `${info.ino}:${info.mtimeMs}:${info.size}`;
  } catch {
    return "missing";
  }
}

/**
 * Synchronous {@link fingerprint}, for the one caller that must not yield to the thread pool:
 * the spawn path reads the fingerprint just before it starts the runtime (sprint-203/t002), and
 * an extra I/O tick there would let a prompt's answer overtake the session's attach.
 */
export function fingerprintSync(configPath: string): string {
  try {
    const info = statSync(configPath);
    return `${info.ino}:${info.mtimeMs}:${info.size}`;
  } catch {
    return "missing";
  }
}

/** One enabled, valid stdio entry — what the idle reaper's argv matcher needs (D16/D26). */
export interface EnabledStdioEntry {
  name: string;
  command: string;
  args: string[];
}

function collectEnabledStdioEntries(doc: McpConfigDocument): EnabledStdioEntry[] {
  const servers = isJsonObject(doc.mcpServers) ? doc.mcpServers : {};
  const entries: EnabledStdioEntry[] = [];
  for (const [name, raw] of Object.entries(servers)) {
    if (!mcpServerNameSchema.safeParse(name).success) continue;
    const parsed = mcpServerEntrySchema.safeParse(raw);
    if (!parsed.success) continue;
    const entry = parsed.data;
    if (entry.command === undefined) continue; // HTTP entry
    if (entry.enabled === false) continue;
    entries.push({ name, command: entry.command, args: entry.args ?? [] });
  }
  return entries;
}

/** Cached by config path and the file's `ino:mtimeMs:size` fingerprint. */
const stdioEntriesCache = new Map<string, { fingerprint: string; entries: EnabledStdioEntry[] }>();

/**
 * Enabled, valid stdio entries of `mcp.json`, cached by the file's fingerprint (the reaper calls
 * this on every idle check). An unreadable or missing file yields no entries.
 */
export async function enabledStdioEntries(configPath: string): Promise<EnabledStdioEntry[]> {
  // Fingerprint before reading: if the file changes concurrently, the next call sees the new
  // fingerprint and re-reads (never the reverse — content from before a change under a new
  // fingerprint).
  const fp = await fingerprint(configPath);
  const cached = stdioEntriesCache.get(configPath);
  if (cached !== undefined && cached.fingerprint === fp) return cached.entries;

  const read = await readMcpConfig(configPath);
  const entries = read.ok ? collectEnabledStdioEntries(read.doc) : [];
  stdioEntriesCache.set(configPath, { fingerprint: fp, entries });
  return entries;
}
