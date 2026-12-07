/**
 * Turns extension-pack data into what the Extensions panel and the onboarding summary show:
 * status labels and tones, report lines, the automatic-install note, and a pack's overall state.
 * Pure — components only bind it to the DOM.
 *
 * swe/features/extension-packs-settings.md § Public contract 3–4;
 * swe/features/desktop-onboarding.md § Behavior ("pack state for the summary and the toast").
 */

import type {
  ExtensionPacksListResponse,
  ExtensionPacksSetResponse,
  ExtensionSyncReport,
} from "@av-pi-studio/protocol";

export type StatusTone = "success" | "warning" | "danger" | "muted" | "neutral";

export interface StatusView {
  label: string;
  tone: StatusTone;
}

const STATUS_VIEWS: Readonly<Record<string, StatusView>> = {
  installed: { label: "Installed", tone: "success" },
  pending: { label: "Not installed yet", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
  user_removed: { label: "Removed by you", tone: "muted" },
  user_modified: { label: "Changed by you", tone: "warning" },
  deprecated: { label: "Deprecated", tone: "muted" },
  not_selected: { label: "Off", tone: "muted" },
  left_installed: { label: "Still installed", tone: "neutral" },
};

/** An unknown status (a newer daemon) passes through verbatim with the neutral tone. */
export function statusView(status: string): StatusView {
  return STATUS_VIEWS[status] ?? { label: status, tone: "neutral" };
}

const MAX_MESSAGE_LENGTH = 100;

function firstLine(message: string): string {
  const line = message.split("\n")[0] ?? "";
  return line.length > MAX_MESSAGE_LENGTH ? `${line.slice(0, MAX_MESSAGE_LENGTH - 1)}…` : line;
}

/** installed / removed / kept / failure lines of a sync report; empty sections add no line. */
export function reportLines(report: ExtensionSyncReport): string[] {
  const lines: string[] = [];
  if (report.installed.length > 0) lines.push(`Installed: ${report.installed.join(", ")}`);
  const removed = report.removed ?? [];
  if (removed.length > 0) lines.push(`Removed: ${removed.join(", ")}`);
  for (const k of report.kept ?? []) {
    lines.push(`Kept ${k.source}: still used by pack ${k.pack}`);
  }
  for (const f of report.failures) {
    lines.push(
      `Failed to ${f.action ?? "install"} ${f.source} (${f.pack}): ${f.reason} — ${firstLine(f.message)}`,
    );
  }
  return lines;
}

export type PackState =
  | { kind: "installing" }
  | { kind: "installed" }
  | { kind: "not_installed_auto_off" }
  | { kind: "failed"; reason: string }
  | { kind: "off" };

/** What a pack request ended with: the answer, or a transport error (timeout, rpc_error). */
export type PackResponse = ExtensionPacksSetResponse | ExtensionPacksListResponse | Error;

/**
 * The pack's overall state after (or during) a request. `response` is `undefined` before any answer.
 * Order: in flight; transport error; `ok:false`; a report failure for the pack; then the entries.
 */
export function packState(
  pack: string,
  response: PackResponse | undefined,
  inFlight: boolean,
): PackState {
  if (inFlight) return { kind: "installing" };
  if (response === undefined) return { kind: "off" };
  if (response instanceof Error) return { kind: "failed", reason: response.message };
  if (response.type === "extension_packs_set_response") {
    if (!response.ok) return { kind: "failed", reason: response.error ?? "request failed" };
    const failure = response.report?.failures.find((f) => f.pack === pack);
    if (failure) return { kind: "failed", reason: failure.reason };
  }
  if (!response.selected.includes(pack)) return { kind: "off" };
  const entries = response.packs.find((p) => p.id === pack)?.packages ?? [];
  const failed = entries.find((e) => e.status === "failed");
  if (failed) return { kind: "failed", reason: failed.lastError?.reason ?? "failed" };
  if (entries.some((e) => e.status === "pending")) {
    return response.autoSync ? { kind: "installing" } : { kind: "not_installed_auto_off" };
  }
  return { kind: "installed" };
}

export const AUTO_SYNC_OFF_NOTE =
  "Automatic installs are off on this daemon: adding or removing a pack does not install or uninstall its packages. Use Install missing to install them.";

/** The header note when automatic installs are off; `undefined` when they are on. */
export function autoSyncNote(autoSync: boolean): string | undefined {
  return autoSync ? undefined : AUTO_SYNC_OFF_NOTE;
}

function relativeTime(at: Date, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} d ago`;
}

/** "Last sync: 5 min ago, ok" — `undefined` when no sync has run. An unparsable time shows the raw string. */
export function lastSyncLine(
  lastSync: { at: string; outcome: string } | undefined,
  now: Date,
): string | undefined {
  if (!lastSync) return undefined;
  const at = new Date(lastSync.at);
  const when = Number.isNaN(at.getTime()) ? lastSync.at : relativeTime(at, now);
  return `Last sync: ${when}, ${lastSync.outcome}`;
}
