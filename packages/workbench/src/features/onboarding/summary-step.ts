/**
 * The summary's content (`swe/features/desktop-onboarding.md` § 4, O12, C1; grill P6): the daemon (name,
 * kind, version) with the outdated-daemon warning, the provider state and, for "Scientist", the pack's
 * state. Pure: the component reads the stores and binds the rows. No React.
 */

import { outdatedDaemonNotice } from "../connection/outdated-daemon.js";
import { type PackResponse, packState } from "../extensions/extensions-presentation.js";
import { type DaemonKind, type Persona, personaPlan } from "./onboarding-flow.js";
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
}

export interface SummaryView {
  rows: SummaryRow[];
  /** C1: the outdated-daemon notice, repeated; `null` when the daemon meets the minimum. */
  warning: string | null;
  /** The pack's line is a failure that Retry can run again. */
  packRetry: boolean;
}

/** The line for the persona's pack: in flight until the request has answered, then `packState`. */
export function summaryPackLine(request: PackRequestView): PackLine {
  if (request.pack === null || request.inFlight || request.response === undefined) {
    return packLine({ kind: "installing" });
  }
  return packLine(packState(request.pack, request.response, false));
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
  if (pack !== null) rows.push({ label: "Science tools", text: pack.text, tone: pack.tone });

  return {
    rows,
    warning: outdatedDaemonNotice(input.minDaemonVersion, input.version),
    packRetry: pack?.retry ?? false,
  };
}
