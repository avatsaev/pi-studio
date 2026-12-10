/**
 * The summary's content (`swe/features/desktop-onboarding.md` § 4, O12, C1, S8; grill P6, D31): the daemon
 * (name, kind, version) with the outdated-daemon warning, the provider state and, for "Scientist", the
 * pack's state and the science step's two rows. Also the science step's wait (S3, S4), read from the same
 * pack request. Pure: the component reads the stores and binds the rows. No React.
 */

import type { PrerequisiteState } from "@av-pi-studio/protocol";
import { outdatedDaemonNotice } from "../connection/outdated-daemon.js";
import {
  type PackResponse,
  type PackState,
  packState,
} from "../extensions/extensions-presentation.js";
import { prerequisiteLine } from "../extensions/prerequisite-line.js";
import {
  type DaemonKind,
  type Persona,
  type ScienceOutcome,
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
   * How the science step ended; `null` when it did not run (not eligible), which reads as not chosen
   * with no known command.
   */
  science: ScienceOutcome | null;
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
 * What the science step waits for (S3, S4): `installing` while the request is in flight (or has not
 * answered); `ready` once the pack is installed; `failed` for anything that leaves nothing to run: a
 * failed or rejected request, a pack not selected, or entries that stay pending with automatic installs off.
 */
export function scienceWait(request: PackRequestView): "installing" | "ready" | "failed" {
  const state = requestState(request);
  if (state.kind === "installing") return "installing";
  return state.kind === "installed" ? "ready" : "failed";
}

const KIND_OF_WORK_ANSWERED = "Chosen. MolAgent loads the skills for it";
const KIND_OF_WORK_NOT_CHOSEN = "Not chosen. Run /molagent:onboarding in any chat";
const MACHINE_SETUP = "Run /molagent:init in a chat to set up this machine's programs and cluster";

/** S8: the rows after the pack's; "Machine setup" only when the command existed (it ran). */
function scienceRows(science: ScienceOutcome | null): SummaryRow[] {
  const rows: SummaryRow[] = [
    {
      label: "Kind of work",
      text: science === "answered" ? KIND_OF_WORK_ANSWERED : KIND_OF_WORK_NOT_CHOSEN,
      tone: science === "answered" ? "success" : "muted",
    },
  ];
  if (science === "answered" || science === "dismissed") {
    rows.push({ label: "Machine setup", text: MACHINE_SETUP, tone: "muted" });
  }
  return rows;
}

export function summaryView(input: SummaryInput): SummaryView {
  const { entry } = input;
  const rows: SummaryRow[] = [
    { label: "Daemon", text: entry?.name ?? input.hostname ?? "Unnamed", tone: null },
  ];
  if (entry !== null) rows.push({ label: "Kind", text: KIND_LABELS[entry.kind], tone: null });
  rows.push({ label: "Version", text: input.version ?? "Not reported", tone: null });

  const provider = providerLine(input.providerAuth, input.providers);
  rows.push({ label: "Model provider", text: provider.text, tone: provider.tone });

  const pack =
    personaPlan(input.persona).packsAdded.length > 0 ? summaryPackLine(input.pack) : null;
  const prerequisites = pack === null ? [] : input.prerequisites.map(prerequisiteLine);
  if (pack !== null) {
    rows.push({ label: "Science tools", text: pack.text, tone: pack.tone });
    for (const line of prerequisites) {
      rows.push({
        label: line.label,
        text: line.status,
        tone: line.tone === "neutral" ? null : line.tone,
      });
    }
    rows.push(...scienceRows(input.science));
  }

  return {
    rows,
    warning: outdatedDaemonNotice(input.minDaemonVersion, input.version),
    packRetry: (pack?.retry ?? false) || prerequisites.some((line) => line.retry),
  };
}
