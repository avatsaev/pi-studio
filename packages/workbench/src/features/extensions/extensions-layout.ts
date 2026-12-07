/**
 * Where each Pi package shows in Settings → Extensions (swe/features/extension-packs-settings.md
 * § Panel layout): a package belongs to the first added pack that lists it (Core is always added)
 * and is shown there; every other package is under "Your packages". Each package appears once.
 * Pure; tested in `extensions-layout.test.ts`.
 */

import type {
  ExtensionEntryInfo,
  ExtensionPackInfo,
  ExtensionPacksListResponse,
  PiPackageInfo,
} from "@av-pi-studio/protocol";
import { statusView, type StatusView } from "./extensions-presentation.js";

export const CORE_PACK_ID = "core";

/** One entry of a pack, with the installed package it is when Pi has it. */
export interface PackRow {
  entry: ExtensionEntryInfo;
  pkg: PiPackageInfo | undefined;
}

export interface PackView {
  pack: ExtensionPackInfo;
  /** Core, or chosen with Add pack. */
  added: boolean;
  core: boolean;
  rows: PackRow[];
  /** Entries Pi has installed now. */
  installed: number;
  /** An added pack with an entry not installed or failed: it opens by itself. */
  attention: boolean;
}

export interface ExtensionsLayout {
  packs: PackView[];
  /** Installed packages no added pack lists, in the daemon's order. */
  yours: PiPackageInfo[];
  /** Entries of added packs that "Install missing" installs (not installed yet, or failed). */
  missing: number;
}

const MISSING_STATUSES: Readonly<Record<string, true>> = { pending: true, failed: true };

/** Whether an entry with no installed package is one "Install missing" retries. */
export function isMissing(row: PackRow): boolean {
  return row.pkg === undefined && MISSING_STATUSES[row.entry.status] === true;
}

/** `packages` is `undefined` while the package list loads or failed: rows then go by the pack's
 *  own status, and "Your packages" is empty. */
export function extensionsLayout(
  data: Pick<ExtensionPacksListResponse, "packs" | "selected">,
  packages: readonly PiPackageInfo[] | undefined,
): ExtensionsLayout {
  const byIdentity = new Map((packages ?? []).map((pkg) => [pkg.identity, pkg]));
  const claimed = new Set<string>();
  let missing = 0;

  const packs = data.packs.map((pack): PackView => {
    const core = pack.id === CORE_PACK_ID;
    const added = core || data.selected.includes(pack.id);
    const rows = pack.packages.map((entry) => ({ entry, pkg: byIdentity.get(entry.identity) }));
    if (added) for (const row of rows) claimed.add(row.entry.identity);
    const installed = rows.filter((row) =>
      packages ? row.pkg !== undefined : row.entry.status === "installed",
    ).length;
    const packMissing = added ? rows.filter(isMissing).length : 0;
    missing += packMissing;
    return { pack, added, core, rows, installed, attention: packMissing > 0 };
  });

  const yours = (packages ?? []).filter((pkg) => !claimed.has(pkg.identity));
  return { packs, yours, missing };
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

/** The line under a pack's title: what it is, then how much of it is installed (or its size when
 *  it is not added). */
export function packSummary(view: PackView): string {
  const total = view.rows.length;
  const count = view.added ? `${view.installed} of ${total} installed` : plural(total, "package");
  return view.pack.description ? `${view.pack.description} · ${count}` : count;
}

const ENTRY_BADGES: Readonly<Record<string, StatusView>> = {
  pending: { label: "Not installed", tone: "warning" },
  failed: { label: "Install failed", tone: "danger" },
};

/** The label on a pack entry Pi does not have installed: why it is missing. */
export function entryBadge(status: string): StatusView {
  return ENTRY_BADGES[status] ?? statusView(status);
}
