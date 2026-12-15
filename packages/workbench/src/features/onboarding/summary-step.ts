/**
 * The summary's content (`swe/features/desktop-onboarding.md` § 4, O12, C1, R9; grill P6, D31): the daemon
 * (name, kind, version) with the outdated-daemon warning, the provider state and, for "Scientist", the
 * pack's state and the research-interests step's two rows. Also the interests step's wait (R3, R4), read
 * from the same pack request, and the primary button's label. Pure: the component reads the stores and
 * binds the rows. No React.
 */

import type { PrerequisiteState } from "@av-pi-studio/protocol";
import { outdatedDaemonNotice } from "../connection/outdated-daemon.js";
import {
  type PackResponse,
  type PackState,
  packState,
} from "../extensions/extensions-presentation.js";
import { prerequisiteLine } from "../extensions/prerequisite-line.js";
import { appNameOf, appTitleOf } from "./app-name.js";
import {
  type DaemonKind,
  type InterestsOutcome,
  type Persona,
  personaPlan,
} from "./onboarding-flow.js";
import { type PackLine, type PackTone, packLine } from "./pack-install.js";
import { type ProviderListView, providerLine } from "./provider-step.js";

export interface SummaryRow {
  label: string;
  text: string;
  tone: PackTone | null;
}

const KIND_LABELS: Record<DaemonKind, string> = {
  local: "This machine",
  ssh: "SSH host",
  direct: "Address",
  relay: "Pairing link",
};

/** The pack request as the store holds it. */
export interface PackRequestView {
  pack: string | null;
  inFlight: boolean;
  response: PackResponse | undefined;
}

export interface SummaryInput {
  /** The registry's current entry; `null` where the host has none. */
  entry: { name: string; kind: DaemonKind } | null;
  /** From `server_info`. */
  hostname: string | undefined;
  version: string | undefined;
  /** `app.minDaemonVersion`, absent in the browser. */
  minDaemonVersion: string | undefined;
  providerAuth: boolean;
  providers: ProviderListView;
  persona: Persona;
  pack: PackRequestView;
  /**
   * How the research-interests step ended; `null` when it did not run (not entered), which reads as
   * `skipped` (R2).
   */
  interests: InterestsOutcome | null;
  /** The persona's pack's prerequisites from the live pack list (`ExtensionPackInfo.prerequisites`). */
  prerequisites: readonly PrerequisiteState[];
}

export interface SummaryView {
  rows: SummaryRow[];
  /** C1: the outdated-daemon notice, repeated; `null` when the daemon meets the minimum. */
  warning: string | null;
  /** The pack's line is a failure that Retry can run again. */
  packRetry: boolean;
}

/**
 * The persona's pack as the request stands: in flight until the request has answered, then
 * `packState`. An answer is final (the set request waits for its sync, the list answer for a running
 * one: `pack-install-store.ts`), so entries it still shows as pending are not installing: nothing is
 * installing them (a skipped sync), and Retry is offered.
 */
function requestState(request: PackRequestView): PackState {
  if (request.pack === null || request.inFlight || request.response === undefined) {
    return { kind: "installing" };
  }
  const state = packState(request.pack, request.response, false);
  return state.kind === "installing" ? { kind: "failed", reason: "not installed" } : state;
}

/** The line for the persona's pack: in flight until the request has answered, then `packState`. */
export function summaryPackLine(request: PackRequestView): PackLine {
  return packLine(requestState(request));
}

/**
 * What the research-interests step waits for (R3, R4): `installing` while the request is in flight (or
 * has not answered); `ready` once the pack is installed; `failed` for anything that leaves nothing to
 * set: a failed or rejected request, a pack not selected, or entries that stay pending with automatic
 * installs off.
 */
export function packWait(request: PackRequestView): "installing" | "ready" | "failed" {
  const state = requestState(request);
  if (state.kind === "installing") return "installing";
  return state.kind === "installed" ? "ready" : "failed";
}

/** R9: the primary button, "Start using <app title>" (the persona's: "MolAgent" or "Pi Studio"). */
export function summaryButtonLabel(persona: Persona): string {
  return `Start using ${appTitleOf(appNameOf(persona))}`;
}

const SKILLS_SKIPPED = "All. Change them in Settings → Skills";
const SKILLS_NOT_SAVED = "Not saved. Set them in Settings → Skills";

/** R9: the category row's text and tone; `null` (no row) when the pack did not install. */
function categoriesRow(outcome: InterestsOutcome): SummaryRow | null {
  const label = "Skill categories";
  switch (outcome.kind) {
    case "saved": {
      if (outcome.labels.length > 0) {
        return { label, text: outcome.labels.join(", "), tone: "success" };
      }
      const always =
        outcome.alwaysLabels.length > 0 ? ` (${outcome.alwaysLabels.join(", ")} only)` : "";
      return { label, text: `None${always}`, tone: "muted" };
    }
    case "save_failed":
      return { label, text: SKILLS_NOT_SAVED, tone: "warning" };
    case "skipped":
      return { label, text: SKILLS_SKIPPED, tone: "muted" };
    case "unavailable":
      return null;
  }
}

/** R9: the rows after the pack's; "Machine setup" only when the step read the catalog's text. */
function interestsRows(interests: InterestsOutcome | null): SummaryRow[] {
  const outcome = interests ?? ({ kind: "skipped" } as const);
  const rows: SummaryRow[] = [];
  const categories = categoriesRow(outcome);
  if (categories !== null) rows.push(categories);
  if ((outcome.kind === "saved" || outcome.kind === "save_failed") && outcome.setup !== undefined) {
    rows.push({ label: "Machine setup", text: outcome.setup, tone: "muted" });
  }
  return rows;
}

export function summaryView(input: SummaryInput): SummaryView {
  const { entry } = input;
  const { packLabel } = personaPlan(input.persona);
  const rows: SummaryRow[] = [
    { label: "Daemon", text: entry?.name ?? input.hostname ?? "Unnamed", tone: null },
  ];
  if (entry !== null) rows.push({ label: "Connection", text: KIND_LABELS[entry.kind], tone: null });
  rows.push({ label: "Version", text: input.version ?? "Not reported", tone: null });

  const provider = providerLine(input.providerAuth, input.providers);
  rows.push({ label: "Model providers", text: provider.text, tone: provider.tone });

  const pack = packLabel === null ? null : { label: packLabel, line: summaryPackLine(input.pack) };
  const prerequisites = pack === null ? [] : input.prerequisites.map(prerequisiteLine);
  if (pack !== null) {
    rows.push({ label: pack.label, text: pack.line.text, tone: pack.line.tone });
    for (const line of prerequisites) {
      rows.push({
        label: line.label,
        text: line.status,
        tone: line.tone === "neutral" ? null : line.tone,
      });
    }
    rows.push(...interestsRows(input.interests));
  }

  return {
    rows,
    warning: outdatedDaemonNotice(input.minDaemonVersion, input.version),
    packRetry: (pack?.line.retry ?? false) || prerequisites.some((line) => line.retry),
  };
}
