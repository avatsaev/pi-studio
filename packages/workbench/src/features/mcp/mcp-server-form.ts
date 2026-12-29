/**
 * Pure state, validation and entry builder of the MCP server add/edit form
 * (swe/features/mcp-servers.md § Panel "Form", § Secret display, D7, D10, D22, P2).
 *
 * The form works from an `McpServerView` (the only shape the panel has): `{kind:"set"}` secrets
 * arrive without a value and stay hidden until retyped; reference rows arrive as written.
 * `buildMcpSaveRequest` returns `mcp_servers_save_request`'s fields (minus `type`/`requestId`):
 * a kept `{kind:"set"}` row goes into `keepSecrets` and never into `entry`; a reference row is
 * sent in `entry` as written; an edit keeps the stored name/transport fixed and carries the
 * current `expectedHash`.
 *
 * Pure — no React, no store access — so every branch is covered by node tests (this package's
 * no-jsdom testing convention, AGENTS.md § "Framework-free testing convention: no jsdom").
 */

import {
  MCP_EXPOSURE_ALIASES,
  MCP_EXPOSURES,
  mcpCollisionKey,
  mcpIssueReason,
  mcpServerEntrySchema,
  mcpServerNameIssue,
  type McpEntryExposure,
  type McpKeepSecrets,
  type McpServerEntry,
  type McpServerView,
  type ProviderAuthInfo,
  type SecretView,
} from "@av-pi-studio/protocol";

/** Shown on an entry with an `oauth` block (D10: `oauth.*` is edited via Paste JSON only). */
export const MCP_OAUTH_EDIT_NOTE = "custom OAuth client — edit via Paste JSON";

/** The Panel's reminder that secrets belong in `env`/`headers`, not `args`/`url`/`cwd`. */
export const MCP_SECRETS_NOTE =
  "Secrets belong in env or headers; references like ${NAME} are shown as written.";

export type McpFormTransport = "stdio" | "http";
export type McpExposureValue = McpEntryExposure | "";

/** Choices of the exposure select; "" keeps Pi's default (`codemode`) by omitting the key. */
export const MCP_EXPOSURE_OPTIONS: { value: McpExposureValue; label: string }[] = [
  { value: "", label: "Default (codemode)" },
  ...MCP_EXPOSURES.map((value) => ({ value: value as McpExposureValue, label: value })),
  ...Object.keys(MCP_EXPOSURE_ALIASES).map((value) => ({
    value: value as McpExposureValue,
    label: `${value} (alias for ${MCP_EXPOSURE_ALIASES[value]})`,
  })),
];

/** Choices of the Advanced protocol select; "" omits the key. */
export const MCP_PROTOCOL_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Default" },
  { value: "auto", label: "auto" },
  { value: "2026-07-28", label: "2026-07-28" },
];

/** One row of the env or headers table. */
export interface McpSecretRow {
  key: string;
  /** Reference value as written, or the newly typed value; "" for an untouched stored secret. */
  value: string;
  /** True when the stored value crossed the wire as `{kind:"set"}` and is hidden from the form. */
  stored: boolean;
  /** True for a row that came from the stored entry (reference rows; hidden ones set `stored`). */
  fromStored?: boolean;
  /** The stored entry's key this row came from; compared with `key` to detect a rename. */
  originalKey?: string;
  /** True once the user changed this stored row's key or value. */
  edited?: boolean;
}

/** A stored secret row is kept when it was `{kind:"set"}` and the user did not retype it. */
export function mcpSecretRowKept(row: McpSecretRow): boolean {
  return row.stored && row.value === "";
}

/**
 * What a secret row's input carries (D7): a stored secret is hidden, so its field is empty until
 * the user types a replacement; a reference row carries its written value.
 */
export function mcpSecretRowDisplay(row: McpSecretRow): string {
  return row.value;
}

/** Placeholder of a secret row's input: only it announces a hidden stored secret. */
export function mcpSecretRowPlaceholder(row: McpSecretRow): string {
  return mcpSecretRowKept(row)
    ? "Secret is set — leave empty to keep it, or type to replace"
    : "${NAME} or a literal value";
}

export interface McpToolExposureRow {
  pattern: string;
  exposure: McpEntryExposure;
}

/** Row-list edits of the form (args, env, headers, toolExposure). Pure so the dialog's row
 *  handling is node-tested like the rest of the form module. */

export function updateMcpArg(args: readonly string[], index: number, value: string): string[] {
  return args.map((arg, i) => (i === index ? value : arg));
}

export function addMcpArg(args: readonly string[]): string[] {
  return [...args, ""];
}

export function removeMcpArg(args: readonly string[], index: number): string[] {
  return args.filter((_, i) => i !== index);
}

export function updateMcpSecretRow(
  rows: readonly McpSecretRow[],
  index: number,
  patch: Partial<Pick<McpSecretRow, "key" | "value">>,
): McpSecretRow[] {
  return rows.map((row, i) => {
    if (i !== index) return row;
    const next: McpSecretRow = { ...row, ...patch };
    const isStoredRow = row.stored || row.fromStored === true;
    if (isStoredRow && patch.value !== undefined && patch.value !== row.value) {
      next.edited = true;
    }
    return next;
  });
}

export function addMcpSecretRow(rows: readonly McpSecretRow[]): McpSecretRow[] {
  return [...rows, { key: "", value: "", stored: false }];
}

export function removeMcpSecretRow(rows: readonly McpSecretRow[], index: number): McpSecretRow[] {
  return rows.filter((_, i) => i !== index);
}

export function updateMcpToolExposureRow(
  rows: readonly McpToolExposureRow[],
  index: number,
  patch: Partial<Pick<McpToolExposureRow, "pattern" | "exposure">>,
): McpToolExposureRow[] {
  return rows.map((row, i) => (i === index ? { ...row, ...patch } : row));
}

export function addMcpToolExposureRow(rows: readonly McpToolExposureRow[]): McpToolExposureRow[] {
  return [...rows, { pattern: "", exposure: "codemode" }];
}

export function removeMcpToolExposureRow(
  rows: readonly McpToolExposureRow[],
  index: number,
): McpToolExposureRow[] {
  return rows.filter((_, i) => i !== index);
}

/**
 * Choices of the Advanced `auth.provider` select (HTTP only): the daemon's configured providers
 * by id, labelled by their display name; the entry's current provider is kept selectable when
 * the list does not know it. "" omits the `auth` key (OAuth sign-in through Pi only).
 */
export function mcpAuthProviderOptions(
  providers: readonly ProviderAuthInfo[] | undefined,
  current = "",
): { value: string; label: string }[] {
  const options = [{ value: "", label: "None" }];
  const seen = new Set<string>();
  for (const provider of providers ?? []) {
    if (provider.id === "" || seen.has(provider.id)) continue;
    seen.add(provider.id);
    options.push({
      value: provider.id,
      label: provider.name.trim() === "" ? provider.id : provider.name,
    });
  }
  if (current !== "" && !seen.has(current)) options.push({ value: current, label: current });
  return options;
}

/** The stored row an edit form was opened from; its name, transport and hash are fixed. */
export interface McpFormSource {
  name: string;
  transport: McpFormTransport;
  entryHash: string;
  enabled: boolean;
  valid: boolean;
}

export interface McpServerFormState {
  /** Present on edit: `name` and `transport` are fixed to this stored row (D22). */
  source?: McpFormSource;
  name: string;
  transport: McpFormTransport;
  // stdio
  command: string;
  /** One element per argument, kept verbatim (an empty argument is allowed). */
  args: string[];
  cwd: string;
  env: McpSecretRow[];
  // streamable HTTP
  url: string;
  headers: McpSecretRow[];
  // shared
  description: string;
  /** "" omits the key (Pi's default `codemode`). */
  exposure: McpExposureValue;
  /** Text of the timeout field; parsed to a number seconds when saved. */
  timeout: string;
  /** "" omits the key; otherwise `auto` or `2026-07-28`. */
  protocol: string;
  toolExposure: McpToolExposureRow[];
  authProvider: string;
  /** True when the stored entry has an `oauth` block (kept untouched by the daemon on save). */
  hasOAuthClient: boolean;
  /** The "edit via Paste JSON" flag for entries with `oauth`; null otherwise. */
  oauthEditNote: string | null;
}

function secretRows(map: Record<string, SecretView> | undefined): McpSecretRow[] {
  return Object.entries(map ?? {}).map(([key, value]) =>
    value.kind === "reference"
      ? { key, value: value.value, stored: false, fromStored: true, originalKey: key }
      : { key, value: "", stored: true, originalKey: key },
  );
}

/** A blank add form with the chosen transport (name/transport editable). */
export function initialAddFields(transport: McpFormTransport = "stdio"): McpServerFormState {
  return {
    name: "",
    transport,
    command: "",
    args: [],
    cwd: "",
    env: [],
    url: "",
    headers: [],
    description: "",
    exposure: "",
    timeout: "",
    protocol: "",
    toolExposure: [],
    authProvider: "",
    hasOAuthClient: false,
    oauthEditNote: null,
  };
}

/** The edit form of one listed server: name, transport and entry hash stay fixed (D22). */
export function initialEditFields(view: McpServerView): McpServerFormState {
  return {
    source: {
      name: view.name,
      transport: view.transport,
      entryHash: view.entryHash,
      enabled: view.enabled,
      valid: view.valid,
    },
    name: view.name,
    transport: view.transport,
    command: view.command ?? "",
    args: view.args === undefined ? [] : [...view.args],
    cwd: view.cwd ?? "",
    env: secretRows(view.env),
    url: view.url ?? "",
    headers: secretRows(view.headers),
    description: view.description ?? "",
    exposure: view.exposure ?? "",
    timeout: view.timeout === undefined ? "" : String(view.timeout),
    protocol: view.protocol ?? "",
    toolExposure: Object.entries(view.toolExposure ?? {}).map(([pattern, exposure]) => ({
      pattern,
      exposure,
    })),
    authProvider: view.authProvider ?? "",
    hasOAuthClient: view.hasOAuthClient === true,
    oauthEditNote: view.hasOAuthClient === true ? MCP_OAUTH_EDIT_NOTE : null,
  };
}

/** True when the form edits an existing server (name and transport fixed). */
export function isMcpEditForm(fields: McpServerFormState): boolean {
  return fields.source !== undefined;
}

/** Transport can only be chosen on add; an edit keeps the stored transport. */
export function setMcpFormTransport(
  fields: McpServerFormState,
  transport: McpFormTransport,
): McpServerFormState {
  return fields.source !== undefined ? fields : { ...fields, transport };
}

/** Name can only be typed on add; an edit keeps the stored name (D22). */
export function setMcpFormName(fields: McpServerFormState, name: string): McpServerFormState {
  return fields.source !== undefined ? fields : { ...fields, name };
}

export type McpFormField =
  | "name"
  | "command"
  | "args"
  | "cwd"
  | "env"
  | "url"
  | "headers"
  | "description"
  | "exposure"
  | "timeout"
  | "protocol"
  | "toolExposure"
  | "authProvider"
  | "form";

export type McpFormErrors = Partial<Record<McpFormField, string>>;

/** Anything that names an existing server (the current list of views, or bare names). */
export type McpNameRef = string | { name: string };

function existingName(ref: McpNameRef): string {
  return typeof ref === "string" ? ref : ref.name;
}

/**
 * The existing server whose name collides with `name` under Pi's `-`/`_` rule, or undefined.
 * Exact matches count too (add refuses an existing name).
 */
export function findMcpNameCollision(
  name: string,
  existing: readonly McpNameRef[] = [],
): string | undefined {
  const exact = existing.map(existingName).find((candidate) => candidate === name);
  if (exact !== undefined) return exact;
  const key = mcpCollisionKey(name);
  return existing.map(existingName).find((candidate) => mcpCollisionKey(candidate) === key);
}

function collisionMessage(other: string): string {
  return `A server named "${other}" already exists (names differing only in "-" and "_" collide).`;
}

interface SecretBuildResult {
  values: Record<string, string>;
  kept: string[];
  error?: string;
}

interface StoredSecretEntry {
  key: string;
  value: string;
  kept: boolean;
  originalKey: string;
  renamed: boolean;
  edited: boolean;
}

interface SecretBucket {
  /** Rows from the stored entry, by exact current key (never merged with each other). */
  stored: StoredSecretEntry[];
  /** Rows the user added (not rows edited from the stored entry), including empty duplicates. */
  added: { key: string; value: string }[];
}

/** True for a row that came from the stored entry (including one whose value was retyped). */
function isStoredSecretRow(row: McpSecretRow): boolean {
  return row.stored || row.fromStored === true;
}

function secretError(message: string): SecretBuildResult {
  return { values: {}, kept: [], error: message };
}

function duplicateSecretError(
  keys: readonly string[],
  caseInsensitive: boolean,
): SecretBuildResult {
  const named = [...new Set(keys)].map((key) => `"${key}"`).join(", ");
  return secretError(
    caseInsensitive
      ? `Duplicate HTTP header name: ${named} — enter one value per header.`
      : `Duplicate name: ${named} — enter one value per variable.`,
  );
}

/**
 * Build one secret map. Environment variable names are case-sensitive; HTTP header names are
 * case-insensitive. Rows from the stored entry always keep their own exact keys — untouched
 * stored rows are never merged with each other, and an edited stored row replaces its own key
 * only. Only a row the user added may displace stored rows of the same name, and only a
 * non-empty added row does so. Empty duplicates never replace stored values or earlier typed
 * values. Duplicate names (two stored rows colliding, two added rows with the same name, a
 * header rename colliding case-insensitively, or an added row colliding with a typed value on a
 * stored row), renaming an empty kept secret without typing a value, and the `__proto__` key are
 * visible validation errors instead of silent drops or overwrites.
 */
function buildSecretRows(
  rows: readonly McpSecretRow[],
  options: { caseInsensitive?: boolean } = {},
): SecretBuildResult {
  const caseInsensitive = options.caseInsensitive === true;
  const normalize = (key: string): string => (caseInsensitive ? key.toLowerCase() : key);
  const buckets = new Map<string, SecretBucket>();
  const storedExactKeys = new Set<string>();
  let renameError: string | undefined;

  for (const row of rows) {
    const key = row.key.trim();
    if (key === "") {
      if (row.value === "" && !row.stored) continue; // an unused blank row
      return secretError("Enter a name for each value.");
    }
    if (normalize(key) === "__proto__") {
      return secretError('The name "__proto__" is not allowed.');
    }
    const normalized = normalize(key);
    const bucket = buckets.get(normalized) ?? { stored: [], added: [] };
    if (isStoredSecretRow(row)) {
      if (storedExactKeys.has(key)) {
        return duplicateSecretError([key], caseInsensitive);
      }
      storedExactKeys.add(key);
      const originalKey = row.originalKey ?? key;
      const renamed = key !== originalKey;
      const kept = mcpSecretRowKept(row);
      if (renamed && kept) {
        renameError ??= `Type the value to rename stored secret "${originalKey}" to "${key}".`;
      }
      bucket.stored.push({
        key,
        value: row.value,
        kept,
        originalKey,
        renamed,
        edited: row.edited === true,
      });
    } else {
      bucket.added.push({ key, value: row.value });
    }
    buckets.set(normalized, bucket);
  }

  if (renameError !== undefined) return secretError(renameError);

  for (const bucket of buckets.values()) {
    if (bucket.added.length > 1) {
      return duplicateSecretError(
        bucket.added.map((row) => row.key),
        caseInsensitive,
      );
    }
    if (bucket.stored.length > 1 && bucket.stored.some((entry) => entry.renamed)) {
      // A rename must not create a same-name collision with another stored row (header names
      // compare case-insensitively; distinct untouched stored keys differing only in case stay).
      return duplicateSecretError(
        bucket.stored.map((entry) => entry.key),
        caseInsensitive,
      );
    }
    const added = bucket.added[0];
    if (
      added !== undefined &&
      added.value !== "" &&
      bucket.stored.some((entry) => entry.edited && entry.value !== "")
    ) {
      // Both the stored row and the added row carry a value the user entered: keep both visible
      // by refusing the duplicate rather than silently dropping the stored row's typed value.
      return duplicateSecretError(
        [...bucket.stored.map((entry) => entry.key), added.key],
        caseInsensitive,
      );
    }
  }

  const values: Record<string, string> = {};
  const kept: string[] = [];
  for (const bucket of buckets.values()) {
    const added = bucket.added[0];
    if (added !== undefined && added.value !== "") {
      // A row the user added replaces stored rows of the same name (case-insensitively for headers).
      values[added.key] = added.value;
      continue;
    }
    if (bucket.stored.length > 0) {
      for (const entry of bucket.stored) {
        if (entry.kept) kept.push(entry.key);
        else values[entry.key] = entry.value;
      }
      continue;
    }
    if (added !== undefined) {
      // A sole new blank row is still an explicitly empty value.
      values[added.key] = "";
    }
  }
  return { values, kept };
}

function buildToolExposure(
  rows: readonly McpToolExposureRow[],
): Record<string, McpEntryExposure> | undefined {
  const out: Record<string, McpEntryExposure> = {};
  for (const row of rows) {
    const pattern = row.pattern.trim();
    if (pattern === "") continue;
    out[pattern] = row.exposure;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const PATH_TO_FIELD: Readonly<Record<string, McpFormField>> = {
  command: "command",
  args: "args",
  cwd: "cwd",
  env: "env",
  url: "url",
  headers: "headers",
  auth: "authProvider",
  description: "description",
  exposure: "exposure",
  timeout: "timeout",
  protocol: "protocol",
  toolExposure: "toolExposure",
  type: "form",
};

function entryErrorField(
  transport: McpFormTransport,
  path: readonly PropertyKey[],
  message: string,
): McpFormField {
  const head = path[0];
  if (typeof head === "string" && PATH_TO_FIELD[head] !== undefined) {
    return PATH_TO_FIELD[head]!;
  }
  if (message.startsWith("url")) return "url";
  if (message.startsWith("auth")) return "authProvider";
  return transport === "http" ? "url" : "command";
}

/**
 * The fields of `mcp_servers_save_request` minus the envelope, as the SDK's `saveMcpServer`
 * takes them. The index signature matches the wire schema's `.passthrough()` (an `Omit` of a
 * passthrough type collapses to its index signature and loses the named fields).
 */
export interface McpSavePayload {
  [key: string]: unknown;
  name: string;
  mode: "add" | "replace";
  entry: McpServerEntry;
  expectedHash?: string;
  keepSecrets?: McpKeepSecrets;
}

export type McpFormResult =
  | { ok: true; value: McpSavePayload }
  | { ok: false; errors: McpFormErrors };

interface FormEvaluation {
  errors: McpFormErrors;
  request?: McpSavePayload;
}

function evaluateForm(fields: McpServerFormState, existing: readonly McpNameRef[]): FormEvaluation {
  const source = fields.source;
  const editing = source !== undefined;
  const name = editing ? source.name : fields.name.trim();
  const transport = editing ? source.transport : fields.transport;
  const errors: McpFormErrors = {};

  if (!editing) {
    const nameIssue = mcpServerNameIssue(name);
    if (nameIssue !== undefined) errors.name = nameIssue;
    const collision = findMcpNameCollision(name, existing);
    if (collision !== undefined && errors.name === undefined) {
      errors.name = collisionMessage(collision);
    }
  }

  let timeout: number | undefined;
  const timeoutText = fields.timeout.trim();
  if (timeoutText !== "") {
    const parsed = Number(timeoutText);
    if (!Number.isFinite(parsed)) {
      errors.timeout = "Timeout must be a positive number of seconds.";
    } else {
      timeout = parsed;
    }
  }

  // Only the active transport is part of the entry; a row left over from the other transport
  // must not disable Save with an error the form does not show.
  const env =
    transport === "stdio"
      ? buildSecretRows(fields.env)
      : { values: {}, kept: [], error: undefined };
  if (env.error !== undefined) errors.env = env.error;
  const headers =
    transport === "http"
      ? buildSecretRows(fields.headers, { caseInsensitive: true })
      : { values: {}, kept: [], error: undefined };
  if (headers.error !== undefined) errors.headers = headers.error;

  const entry: Record<string, unknown> = {};
  if (transport === "stdio") {
    const command = fields.command.trim();
    if (command !== "") entry.command = command;
    if (fields.args.length > 0) entry.args = [...fields.args];
    const cwd = fields.cwd.trim();
    if (cwd !== "") entry.cwd = cwd;
    if (Object.keys(env.values).length > 0) entry.env = env.values;
  } else {
    const url = fields.url.trim();
    if (url !== "") entry.url = url;
    if (Object.keys(headers.values).length > 0) entry.headers = headers.values;
    const authProvider = fields.authProvider.trim();
    if (authProvider !== "") entry.auth = { provider: authProvider };
  }

  const description = fields.description.trim();
  if (description !== "") entry.description = description;
  if (fields.exposure !== "") entry.exposure = fields.exposure;
  if (timeout !== undefined) entry.timeout = timeout;
  const protocol = fields.protocol.trim();
  if (protocol !== "") entry.protocol = protocol;
  const toolExposure = buildToolExposure(fields.toolExposure);
  if (toolExposure !== undefined) entry.toolExposure = toolExposure;
  // The form does not edit `enabled`; keep a disabled stored entry disabled on replace.
  if (editing && source.enabled === false) entry.enabled = false;

  const parsed = mcpServerEntrySchema.safeParse(entry);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = mcpIssueReason(parsed.error);
    const field =
      issue === undefined
        ? transport === "http"
          ? "url"
          : "command"
        : entryErrorField(transport, issue.path, issue.message);
    if (errors[field] === undefined) errors[field] = message;
    return { errors };
  }

  if (Object.keys(errors).length > 0) return { errors };

  const keepSecrets: McpKeepSecrets = {};
  if (editing) {
    if (env.kept.length > 0) keepSecrets.env = env.kept;
    if (headers.kept.length > 0) keepSecrets.headers = headers.kept;
  }
  const hasKeepSecrets = keepSecrets.env !== undefined || keepSecrets.headers !== undefined;
  const keep = hasKeepSecrets ? { keepSecrets } : {};

  if (editing) {
    return {
      errors,
      request: {
        name: source.name,
        mode: "replace",
        entry: parsed.data,
        expectedHash: source.entryHash,
        ...keep,
      },
    };
  }
  return {
    errors,
    request: { name, mode: "add", entry: parsed.data, ...keep },
  };
}

/** Every form validation error, field by field; empty when the form can be saved. */
export function validateMcpForm(
  fields: McpServerFormState,
  existing: readonly McpNameRef[] = [],
): McpFormErrors {
  return evaluateForm(fields, existing).errors;
}

const ADVANCED_FORM_FIELDS: ReadonlySet<McpFormField> = new Set([
  "timeout",
  "protocol",
  "toolExposure",
  "authProvider",
]);

const TRANSPORT_FORM_FIELDS: Partial<Record<McpFormField, McpFormTransport>> = {
  command: "stdio",
  args: "stdio",
  cwd: "stdio",
  env: "stdio",
  url: "http",
  headers: "http",
  authProvider: "http",
};

/**
 * Validation messages that have no inline spot on screen: an error of the collapsed Advanced
 * section, of a field the current transport hides, or of the form as a whole. The dialog renders
 * these in a visible summary so Save is never disabled without a reason (finding 13).
 */
export function mcpFormHiddenErrors(
  errors: McpFormErrors,
  options: { advancedOpen: boolean; transport: McpFormTransport },
): string[] {
  const hidden: string[] = [];
  for (const [rawField, message] of Object.entries(errors)) {
    if (message === undefined || message === "") continue;
    const field = rawField as McpFormField;
    const needed = TRANSPORT_FORM_FIELDS[field];
    if (needed !== undefined && needed !== options.transport) {
      hidden.push(message);
    } else if (field === "form") {
      hidden.push(message);
    } else if (!options.advancedOpen && ADVANCED_FORM_FIELDS.has(field)) {
      hidden.push(message);
    }
  }
  return hidden;
}

/**
 * Validate the form and build `mcp_servers_save_request`'s fields. On edit the name, transport
 * and expected hash come from the stored row; a colliding name on add is a `name` error.
 */
export function buildMcpSaveRequest(
  fields: McpServerFormState,
  existing: readonly McpNameRef[] = [],
): McpFormResult {
  const evaluated = evaluateForm(fields, existing);
  if (evaluated.request === undefined) return { ok: false, errors: evaluated.errors };
  return { ok: true, value: evaluated.request };
}
