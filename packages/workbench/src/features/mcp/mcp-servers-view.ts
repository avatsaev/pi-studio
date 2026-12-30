/**
 * Pure view logic for Settings → MCP Servers (swe/features/mcp-servers.md § Panel, § Secret
 * display, D7, D25, P8): one row view per listed server, the status chip, transport summary,
 * sign-out eligibility and the refusal code → user text mapping.
 *
 * Kept out of the `.tsx` so every decision is unit-testable in the node env (this package's
 * no-jsdom testing convention, AGENTS.md § "Framework-free testing convention: no jsdom").
 */

import type {
  McpServerView,
  McpStatusSnapshot,
  McpStatusTool,
  SecretView,
} from "@av-pi-studio/protocol";
import type { StatusBadgeVariant } from "@av-pi-studio/ui-library";

/** The chip states named by the spec's Panel section. `disconnected` / `unknown` cover the
 *  wire's open `state` string without hiding it. */
export type McpStatusChipKind =
  | "checking"
  | "connected"
  | "needs-auth"
  | "failed"
  | "disabled"
  | "disconnected"
  | "unavailable"
  | "unknown";

export interface McpStatusChip {
  kind: McpStatusChipKind;
  label: string;
  variant: StatusBadgeVariant;
  /** Effective tool count when connected. */
  toolCount?: number;
  /** The snapshot's reason when unavailable. */
  reason?: McpStatusSnapshot["reason"];
}

export interface McpServerRowView {
  name: string;
  server: McpServerView;
  /** Command basename + args (stdio) or URL host (HTTP). */
  transportSummary: string;
  chip: McpStatusChip;
  /** Tools of the last status run with their effective exposure; empty before a run. */
  tools: McpStatusTool[];
  /** Pi's last error text, when the run reported one. */
  error: string | null;
  /** `/mcp login <name>` when the server needs sign-in; null otherwise. */
  loginHint: string | null;
  /** P8: Sign out (and Remove's "Also sign out") is offered only for OAuth-capable HTTP entries. */
  signOutOffered: boolean;
  /** Rows the form can edit: the daemon's mirror verdict (`valid`). */
  formEditable: boolean;
  valid: boolean;
  invalidReason: string | null;
  enabled: boolean;
  resources: boolean;
}

/** The reasons a status snapshot can be unavailable (`McpStatusSnapshot.reason`). */
export type McpStatusUnavailableReason = NonNullable<McpStatusSnapshot["reason"]>;

function unavailableReasonText(reason: McpStatusUnavailableReason | undefined): string {
  switch (reason) {
    case "timeout":
      return "timed out";
    case "spawn_failed":
      return "could not start Pi";
    case "unparsable":
      return "could not read Pi's status";
    case undefined:
      return "";
  }
}

/** The final path segment of a command as written (both `/` and `\` separators). */
export function mcpCommandBasename(command: string): string {
  const trimmed = command.trim();
  if (trimmed === "") return "";
  const withoutTrailing = trimmed.replace(/[\\/]+$/, "");
  const parts = (withoutTrailing === "" ? trimmed : withoutTrailing).split(/[\\/]/);
  return parts[parts.length - 1] ?? "";
}

/** The URL's host (`host:port` when a port is written); malformed URLs fall back as written. */
export function mcpUrlHost(url: string): string {
  const trimmed = url.trim();
  if (trimmed === "") return "";
  try {
    return new URL(trimmed).host;
  } catch {
    return trimmed;
  }
}

/** Transport summary: command basename + args for stdio, URL host for HTTP. */
export function mcpTransportSummary(
  server: Pick<McpServerView, "transport" | "command" | "args" | "url">,
): string {
  if (server.transport === "http") return mcpUrlHost(server.url ?? "");
  const command = server.command ?? "";
  const head = command === "" ? "" : mcpCommandBasename(command);
  const args = server.args ?? [];
  return (head === "" ? [...args] : [head, ...args]).join(" ");
}

/** Secret display (D7): a reference renders as written, a stored secret as "set". */
export function mcpSecretDisplay(secret: SecretView): string {
  return secret.kind === "reference" ? secret.value : "set";
}

/** The exact header-name set that disqualifies OAuth sign-out (P8). */
export function hasAuthorizationHeader(headers: Record<string, unknown> | undefined): boolean {
  return Object.keys(headers ?? {}).some((key) => key.toLowerCase() === "authorization");
}

/**
 * P8: Pi signs in with OAuth only HTTP servers without an `Authorization` header and without
 * `auth.provider`. Invalid entries are not loaded by Pi, so `pi mcp logout` cannot find them.
 */
export function mcpSignOutOffered(
  server: Pick<McpServerView, "valid" | "transport" | "headers" | "authProvider">,
): boolean {
  if (!server.valid) return false;
  if (server.transport !== "http") return false;
  if (server.authProvider !== undefined) return false;
  return !hasAuthorizationHeader(server.headers);
}

function connectedChip(tools: readonly McpStatusTool[]): McpStatusChip {
  const count = tools.length;
  return {
    kind: "connected",
    label: `Connected · ${count} ${count === 1 ? "tool" : "tools"}`,
    variant: "success",
    toolCount: count,
  };
}

function unavailableChip(reason: McpStatusSnapshot["reason"]): McpStatusChip {
  const text = unavailableReasonText(reason);
  return {
    kind: "unavailable",
    label: text === "" ? "Unavailable" : `Unavailable (${text})`,
    variant: "error",
    ...(reason === undefined ? {} : { reason }),
  };
}

function statusServerChip(state: string, tools: readonly McpStatusTool[]): McpStatusChip {
  switch (state) {
    case "connected":
      return connectedChip(tools);
    case "needs-auth":
      return { kind: "needs-auth", label: "Needs sign-in", variant: "warning" };
    case "failed":
      return { kind: "failed", label: "Failed", variant: "error" };
    case "disabled":
      return { kind: "disabled", label: "Disabled", variant: "muted" };
    case "disconnected":
      return { kind: "disconnected", label: "Disconnected", variant: "warning" };
    case "closed":
      return { kind: "failed", label: "Failed", variant: "error" };
    default:
      return {
        kind: "unknown",
        label: state === "" ? "Unknown" : state,
        variant: "muted",
      };
  }
}

/**
 * The status chip of one row. A snapshot-level `unavailable` wins over every row (D25: "every
 * row shows status unavailable"); then a disabled entry is `disabled` without asking Pi; before
 * a status run or while one runs the chip is `checking`.
 */
export function mcpStatusChip(
  server: McpServerView,
  snapshot: McpStatusSnapshot | undefined,
  statusFetching = false,
): McpStatusChip {
  if (snapshot?.state === "unavailable") {
    // A cached timeout from an older run is stale while the query fetches a new one.
    if (statusFetching) return { kind: "checking", label: "Checking…", variant: "muted" };
    return unavailableChip(snapshot.reason);
  }
  if (!server.enabled) return { kind: "disabled", label: "Disabled", variant: "muted" };
  if (snapshot === undefined || snapshot.state === "none" || snapshot.state === "running") {
    return { kind: "checking", label: "Checking…", variant: "muted" };
  }
  const statusServer = snapshot.servers.find((candidate) => candidate.name === server.name);
  if (statusServer === undefined) {
    // The snapshot is from an older run while the status query is fetching a new one (e.g. the
    // panel was closed during another client's write). Once the run finished, a server Pi
    // omitted stays Unavailable instead of Checking forever.
    if (statusFetching) return { kind: "checking", label: "Checking…", variant: "muted" };
    return { kind: "unavailable", label: "Unavailable", variant: "warning" };
  }
  return statusServerChip(statusServer.state, statusServer.tools);
}

/** One row of the panel from the listed server and the last status snapshot. */
export function mcpServerRowView(
  server: McpServerView,
  snapshot: McpStatusSnapshot | undefined,
  statusFetching = false,
): McpServerRowView {
  // A `running` snapshot carries the previous run's rows (the after-write status reset keeps
  // them); keep each server's last known details until the new run finishes.
  const statusServer =
    snapshot?.state === "ready" || snapshot?.state === "running"
      ? snapshot.servers.find((candidate) => candidate.name === server.name)
      : undefined;
  const chip = mcpStatusChip(server, snapshot, statusFetching);
  const loginHint =
    server.enabled && (chip.kind === "needs-auth" || statusServer?.state === "needs-auth")
      ? `/mcp login ${server.name}`
      : null;
  return {
    name: server.name,
    server,
    transportSummary: mcpTransportSummary(server),
    chip,
    tools: statusServer?.tools ?? [],
    error: statusServer?.error ?? null,
    loginHint,
    signOutOffered: mcpSignOutOffered(server),
    formEditable: server.valid,
    valid: server.valid,
    invalidReason: server.invalidReason ?? null,
    enabled: server.enabled,
    resources: statusServer?.resources === true,
  };
}

/** Every panel row, in the daemon's list order. */
export function mcpServersView(
  servers: readonly McpServerView[],
  snapshot: McpStatusSnapshot | undefined,
  statusFetching = false,
): McpServerRowView[] {
  return servers.map((server) => mcpServerRowView(server, snapshot, statusFetching));
}

const REFUSAL_TEXT: Readonly<Record<string, string>> = {
  stale: "This server changed on disk since it was listed. Reload and try again.",
  exists: "A server with this name already exists.",
  invalid: "The entry is invalid.",
  too_large: "The entry or import is too large.",
  config_unreadable: "mcp.json can't be read; fix it before changing servers.",
  write_failed: "Could not write mcp.json.",
  sign_out_failed: "Sign-out failed; the server was not removed.",
  spawn_failed: "Could not run Pi.",
  not_oauth: "Only OAuth HTTP servers can be signed out.",
  not_found: "That server no longer exists.",
};

/**
 * Maps an `mcp_servers_*` refusal code to user text: the daemon's own `message` wins when it
 * gave one (it names the field or the offending server), else a known code gets a friendlier
 * label, else the raw string renders verbatim (append-only wire convention).
 */
export function mcpRefusalText(error: string | undefined, message?: string): string | null {
  if (!error) return null;
  const detail = message?.trim();
  if (detail) return detail;
  return REFUSAL_TEXT[error] ?? error;
}

/** Panel rows from the listed servers and the status query's current state. */
export function mcpPanelRows(
  servers: readonly McpServerView[],
  status: { data?: McpStatusSnapshot; isFetching?: boolean } | undefined,
): McpServerRowView[] {
  return mcpServersView(servers, status?.data, status?.isFetching === true);
}
