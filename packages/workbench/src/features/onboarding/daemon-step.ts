/**
 * The daemon step's pure decisions beyond the flow reducer (`swe/features/desktop-onboarding.md` § 4,
 * O11; grill D21, D27, P8): the four cards and their texts, which words the connection store's failure
 * gets, when the 15 s clock runs, the outcome that follows the host's calls that rejected, and the key
 * that keeps an automatic action to once per run and state. The effects around them are
 * `use-daemon-step.ts`.
 */

import { type ConnectionState, type RelayConnectReason } from "@av-pi-studio/client";
import {
  type DaemonEntryView,
  type LocalDaemonState,
  type RemoteDaemonState,
} from "../../host/types.js";
import { shortConnectionReason } from "../connection/connection-presentation.js";
import { type DaemonFailure } from "../daemons/daemon-presentation.js";
import {
  type DaemonAction,
  type DaemonKind,
  type DaemonOutcome,
  type DaemonOutcomeInput,
  type TransportFailure,
  daemonOutcome,
  rejectedOutcome,
} from "./onboarding-flow.js";

// ---------------------------------------------------------------------------------------------
// The cards
// ---------------------------------------------------------------------------------------------

export interface DaemonCard {
  kind: DaemonKind;
  title: string;
  /** The card's text; for a disabled card, the reason (P8). */
  text: string;
  disabled: boolean;
}

/** The size in the card's words: whole megabytes, at least 1. */
function megabytes(bytes: number): number {
  return Math.max(1, Math.round(bytes / 1_000_000));
}

/**
 * The four cards (§ 4). "This machine" is disabled with its reason where the system cannot run a
 * local daemon: `localDownloadBytes` absent (P8).
 */
export function daemonCards(localDownloadBytes: number | undefined): DaemonCard[] {
  return [
    localDownloadBytes === undefined
      ? {
          kind: "local",
          title: "This machine",
          text: "This system cannot run a local daemon yet",
          disabled: true,
        }
      : {
          kind: "local",
          title: "This machine",
          text: `Runs the daemon here; the app downloads it (about ${megabytes(localDownloadBytes)} MB)`,
          disabled: false,
        },
    {
      kind: "ssh",
      title: "SSH host",
      text: "Installs and runs the daemon on a server you reach over SSH",
      disabled: false,
    },
    {
      kind: "direct",
      title: "Address",
      text: "A daemon already running at a network address",
      disabled: false,
    },
    {
      kind: "relay",
      title: "Pairing link",
      text: "A daemon reached through a relay, from `pi-studio daemon pair`",
      disabled: false,
    },
  ];
}

/** The footer's primary button once a card is chosen: "This machine" has no form to submit. */
export function daemonPrimaryLabel(kind: DaemonKind): string {
  return kind === "local" ? "Continue" : "Connect";
}

// ---------------------------------------------------------------------------------------------
// What the connection reports
// ---------------------------------------------------------------------------------------------

/** What the connection store keeps of the connection and its last failure. */
export interface ConnectionFacts {
  status: ConnectionState;
  error: string | null;
  errorReason: RelayConnectReason | null;
}

const CODED_MESSAGES = {
  auth_failed: "The daemon refused the password, or needs one.",
  certificate_rejected: "The daemon's certificate is not trusted.",
  host_not_allowed: "The daemon does not accept this host name.",
} as const;

/** The labels of `shortConnectionReason` that name a cause the person can act on. */
const CODED_LABELS: Readonly<Record<string, keyof typeof CODED_MESSAGES>> = {
  "auth failed": "auth_failed",
  "certificate rejected": "certificate_rejected",
  "host not allowed": "host_not_allowed",
};

const MESSAGE_MAX_LENGTH = 300;

/**
 * The failure of the dial this run made, in words for the person, or `null`. The store sets `error`
 * only when `connect()` rejected (the transport does not retry before the first `open`) and clears
 * it when `connect()` starts, so an `error` while the status is not `idle` is this run's; an `idle`
 * status (after `disconnect()`) is a stale one. A relay failure carries the SDK's own code and
 * message; a direct one has only a message, which is matched to a code the way the connection bar
 * matches it; a message that matches none is shown as the desktop app wrote it.
 */
export function transportFailureOf(facts: ConnectionFacts): TransportFailure | null {
  const { status, error, errorReason } = facts;
  if (error === null || status === "idle" || status === "open") return null;
  const text = (error.split("\n")[0] ?? "").trim();
  if (text === "") return null;
  if (errorReason !== null) return { code: errorReason, message: text };
  const code = CODED_LABELS[shortConnectionReason(error)];
  if (code !== undefined) return { code, message: CODED_MESSAGES[code] };
  const message =
    text.length > MESSAGE_MAX_LENGTH ? `${text.slice(0, MESSAGE_MAX_LENGTH - 1)}…` : text;
  return { code: "unexpected", message };
}

// ---------------------------------------------------------------------------------------------
// Following the host
// ---------------------------------------------------------------------------------------------

/** The kind of the registry's current entry, or `null` when none is current. */
export function currentKind(snapshot: {
  currentId: string | null;
  entries: readonly DaemonEntryView[];
}): DaemonKind | null {
  const current = snapshot.entries.find((entry) => entry.id === snapshot.currentId);
  return current?.kind ?? null;
}

/**
 * Whether the run's 15 s clock runs (`DIAL_LIMIT_MS`, O11): from the first dial for an address and
 * a link; from the moment the daemon is `running` for this machine and an SSH host, since the host
 * has no limit once it is up. An open connection stops it.
 */
export function dialClockRunning(
  input: Pick<DaemonOutcomeInput, "kind" | "local" | "remote" | "connection" | "handshake">,
): boolean {
  if (input.connection === "open" && input.handshake) return false;
  switch (input.kind) {
    case "local":
      return input.local.state === "running";
    case "ssh":
      return input.remote.state === "running";
    case "direct":
    case "relay":
      return input.connection !== "idle";
  }
}

export type FollowInput = Omit<DaemonOutcomeInput, "kind"> & {
  /** `null`: the registry has no current entry (an existing install whose entry is gone). */
  kind: DaemonKind | null;
  /** The code `connectCurrent` rejected with (`useDaemonsStore.error`), or `null`. */
  rejection: DaemonFailure | null;
};

/**
 * `daemonOutcome`, plus what `connectCurrent` rejected with: a refusal to dial (a missing secret, an
 * invalid link) is a failure of its own while the states still say "waiting"; a failure the states
 * show keeps its own words.
 */
export function followedOutcome(input: FollowInput): DaemonOutcome {
  const { kind, rejection, ...facts } = input;
  if (kind === null) {
    return rejection === null
      ? { status: "waiting", text: "Connecting" }
      : rejectedOutcome(rejection, null);
  }
  const outcome = daemonOutcome({ ...facts, kind });
  if (rejection === null || outcome.status !== "waiting") return outcome;
  return rejectedOutcome(rejection, { target: "connect" });
}

/** The state of the host's daemon the outcome came from, to tell a failure that is still the old one from a new one. */
export function daemonStateKey(input: Pick<FollowInput, "kind" | "local" | "remote">): string {
  const state: LocalDaemonState | RemoteDaemonState | null =
    input.kind === "local" ? input.local : input.kind === "ssh" ? input.remote : null;
  if (state === null) return "";
  const detail =
    "reason" in state
      ? state.reason
      : "version" in state
        ? state.version
        : "system" in state
          ? state.system
          : "";
  return `${input.kind}:${state.state}:${detail}`;
}

/**
 * The stale failure still to ignore, given the state the daemon is in now: a failure the run began
 * with stays the previous run's only while the state is still that one. Once the state has left it,
 * the same failure again (a retried download failing the same way) is this run's.
 */
export function staleFailureKey(staleKey: string | null, stateKey: string): string | null {
  return staleKey === stateKey ? staleKey : null;
}

/**
 * The key an automatic action runs under, once per run and state (the page keeps the keys of its
 * run): the action and the state it was decided in.
 */
export function autoActionKey(
  action: DaemonAction,
  input: Pick<FollowInput, "kind" | "local" | "remote" | "connection">,
): string {
  const call = action.target === "connect" ? "" : `.${action.call}`;
  return `${action.target}${call}|${daemonStateKey(input)}|${input.connection}`;
}
