/**
 * The onboarding's decisions, with no React (`swe/features/desktop-onboarding.md` § 4, § Behavior,
 * O10–O12; grill D16, D20, D21, D26, D27, P4, P5): the steps and their transitions as a reducer, the
 * daemon step's outcome and time limits, the action the daemon step runs by itself or on Retry, the
 * provider step's skip rule, the research-interests step (entered only when the page says it is
 * eligible, left only by its outcome) and the persona's plan.
 *
 * The page owns the effects. It feeds `daemonOutcome` the host's states and the clock, dispatches the
 * result as `stateChanged`, runs `daemonAutoAction`'s action once per run and state, runs the failed
 * outcome's `retry` on Retry, and calls the host's `finish` when the state says the onboarding is done.
 */

import { type ConnectionState, type RelayConnectReason } from "@av-pi-studio/client";
import { type ProviderAuthInfo } from "@av-pi-studio/protocol";
import {
  type LocalDaemonState,
  type OnboardingStage,
  type RemoteDaemonState,
} from "../../host/types.js";
import { shouldShowProviderOnboardingNudge } from "../chat/onboarding-nudge.js";
import {
  type DaemonFailure,
  type RemoteAction,
  daemonErrorView,
  localStateView,
  remoteStateView,
} from "../daemons/daemon-presentation.js";

// ---------------------------------------------------------------------------------------------
// Steps and the reducer
// ---------------------------------------------------------------------------------------------

export const WELCOME_STEPS = [
  "welcome-1",
  "welcome-2",
  "welcome-3",
  "welcome-4",
  "welcome-5",
] as const;

export type WelcomeStep = (typeof WELCOME_STEPS)[number];

/** The values of the step root's `data-onboarding-step` (O15). */
export type OnboardingStep =
  | WelcomeStep
  | "persona"
  | "daemon"
  | "provider"
  | "interests"
  | "summary";

/**
 * How the research-interests step ended (R8): `saved` (every request answered `ok`: the ticked
 * category labels, the labels of the categories that are always on, and the catalog's `setup` text),
 * `save_failed` (a rejection or `{ok:false}`; `setup` as for `saved`), `unavailable` (the pack did
 * not install: R4) or `skipped` (R2, R5: not entered, or nothing to choose).
 */
export type InterestsOutcome =
  | {
      kind: "saved";
      labels: readonly string[];
      alwaysLabels: readonly string[];
      setup?: string | undefined;
    }
  | { kind: "save_failed"; setup?: string | undefined }
  | { kind: "unavailable" }
  | { kind: "skipped" };

export type Persona = "coding" | "scientist";

/** D7: "Coding" is preselected. */
export const DEFAULT_PERSONA: Persona = "coding";

/** The daemon cards: this machine, an SSH host, an address, a pairing link. */
export type DaemonKind = "local" | "ssh" | "direct" | "relay";

/** The stages the onboarding runs in; `"done"` shows no onboarding. */
export type OnboardingRunStage = Exclude<OnboardingStage, "done">;

/** What the daemon step knows of the connection it waits for. */
export type DaemonOutcome =
  | { status: "waiting"; text: string }
  /** `retry`: what Retry runs; `null` leaves "Choose another" only (e.g. an unsupported host). */
  | { status: "failed"; reason: string; detail?: string; retry: DaemonAction | null }
  | { status: "connected" };

/** The remote calls the daemon step runs: Stop and Restart are the Daemons screen's, asked first there. */
type DaemonRemoteCall = Exclude<RemoteAction["call"], "stop" | "restart">;

/** The action behind Retry and the SSH auto-actions. */
export type DaemonAction =
  | { target: "local"; call: "start" | "refresh" | "update" }
  | { target: "remote"; call: DaemonRemoteCall }
  /** `connectCurrent()`. */
  | { target: "connect" };

export type DaemonPhase =
  /** The four cards; nothing chosen. New stage only. */
  | { phase: "cards" }
  /** A card chosen, nothing submitted: the kind's form (nothing for "local"). Back is allowed. */
  | { phase: "form"; kind: DaemonKind }
  /**
   * Submitted, and the connection awaited. `kind` is `null` on the existing stage (the current
   * entry's own kind). `attemptId` is the entry the onboarding added; `run` counts the starts and
   * the Retry presses, so a clock keyed by it restarts with each.
   */
  | {
      phase: "connecting";
      kind: DaemonKind | null;
      attemptId: string | null;
      run: number;
      outcome: DaemonOutcome;
    };

export interface OnboardingState {
  stage: OnboardingRunStage;
  step: OnboardingStep;
  persona: Persona;
  daemon: DaemonPhase;
  /** At the provider step: `"checking"` until `providersChecked`, then `"list"` (shown). */
  providers: "checking" | "list" | null;
  /**
   * `"finished"`: "Start using Pi Studio". `"handover"` (D26): an existing install's daemon could not
   * be reached; the page hands over to the workbench and opens the Daemons dialog. Either way the
   * host's `finish()` is due (O6).
   */
  exit: "finished" | "handover" | null;
  /**
   * The research-interests step (R1–R8). `eligible` is R2, decided by the page and set by
   * `interestsEligibility` before the provider step is left; `outcome` is what `interestsEnded`
   * stored (`null` when the step did not end: the summary reads that as `skipped`).
   */
  interests: { eligible: boolean; outcome: InterestsOutcome | null };
}

export type OnboardingEvent =
  /** The primary button, Enter. Not used on the daemon step (`submitted`) or the summary (`finish`). */
  | { type: "continue" }
  | { type: "back" }
  | { type: "skipIntro" }
  | { type: "choosePersona"; persona: Persona }
  | { type: "chooseKind"; kind: DaemonKind }
  /** The form was accepted (or "This machine" confirmed): `attemptId` is the entry it added. */
  | { type: "submitted"; attemptId?: string }
  /**
   * The outcome changed: from `daemonOutcome`, or from a failed host call (`rejectedOutcome`). A
   * failure stays until Retry; `connected` wins over a failure.
   */
  | { type: "stateChanged"; outcome: DaemonOutcome }
  /** At the provider step, the answer of `shouldShowProviderStep`. */
  | { type: "providersChecked"; show: boolean }
  /** R2, from the page: whether the step is entered after the provider step. Sent before that step is left. */
  | { type: "interestsEligibility"; eligible: boolean }
  /** R8: the research-interests step ended; the summary follows. */
  | { type: "interestsEnded"; outcome: InterestsOutcome }
  | { type: "retry" }
  | { type: "chooseAnother" }
  | { type: "finish" };

const CONNECTING: DaemonOutcome = { status: "waiting", text: "Connecting" };
const RETRYING: DaemonOutcome = { status: "waiting", text: "Trying again" };

export function initialOnboardingState(stage: OnboardingRunStage): OnboardingState {
  return {
    stage,
    step: "welcome-1",
    persona: DEFAULT_PERSONA,
    // The existing stage connects to the current entry while the screens are read (D20).
    daemon:
      stage === "existing"
        ? { phase: "connecting", kind: null, attemptId: null, run: 1, outcome: CONNECTING }
        : { phase: "cards" },
    providers: null,
    exit: null,
    interests: { eligible: false, outcome: null },
  };
}

function welcomeIndex(step: OnboardingStep): number {
  return (WELCOME_STEPS as readonly OnboardingStep[]).indexOf(step);
}

/** Leaves the provider step: the research-interests step when eligible (R1, R2), else the summary. */
function leaveProviders(state: OnboardingState): OnboardingState {
  return { ...state, step: state.interests.eligible ? "interests" : "summary", providers: null };
}

/** Moves on when the daemon is connected, or hands over when an existing install's daemon failed (D26). */
function advance(state: OnboardingState): OnboardingState {
  if (state.exit !== null || state.step !== "daemon" || state.daemon.phase !== "connecting") {
    return state;
  }
  const { outcome } = state.daemon;
  if (outcome.status === "connected") return { ...state, step: "provider", providers: "checking" };
  if (outcome.status === "failed" && state.stage === "existing") {
    return { ...state, exit: "handover" };
  }
  return state;
}

function onContinue(state: OnboardingState): OnboardingState {
  const index = welcomeIndex(state.step);
  if (index >= 0) {
    return {
      ...state,
      step: index === WELCOME_STEPS.length - 1 ? "persona" : WELCOME_STEPS[index + 1]!,
    };
  }
  switch (state.step) {
    case "persona":
      // The existing stage skips the daemon choice (D20): it waits for the daemon it already has.
      return advance({ ...state, step: "daemon" });
    case "provider":
      return state.providers === "list" ? leaveProviders(state) : state;
    default:
      return state;
  }
}

function onBack(state: OnboardingState): OnboardingState {
  const index = welcomeIndex(state.step);
  if (index > 0) return { ...state, step: WELCOME_STEPS[index - 1]! };
  if (state.step === "persona") return { ...state, step: "welcome-5" };
  if (state.step !== "daemon") return state;
  // Back only before a choice is submitted (D6, D27).
  if (state.daemon.phase === "form") return { ...state, daemon: { phase: "cards" } };
  if (state.daemon.phase === "cards") return { ...state, step: "persona" };
  return state;
}

function onStateChanged(state: OnboardingState, next: DaemonOutcome): OnboardingState {
  const { daemon } = state;
  if (state.exit !== null || daemon.phase !== "connecting") return state;
  const current = daemon.outcome;
  if (current.status === "connected") return state;
  // A failure is kept until Retry: a later wait or failure does not replace it.
  if (current.status === "failed" && next.status !== "connected") return state;
  return advance({ ...state, daemon: { ...daemon, outcome: next } });
}

export function onboardingReducer(state: OnboardingState, event: OnboardingEvent): OnboardingState {
  if (state.exit !== null) return state;
  switch (event.type) {
    case "continue":
      return onContinue(state);
    case "back":
      return onBack(state);
    case "skipIntro":
      return welcomeIndex(state.step) >= 0 ? { ...state, step: "persona" } : state;
    case "choosePersona":
      return state.step === "persona" ? { ...state, persona: event.persona } : state;
    case "chooseKind":
      return state.step === "daemon" &&
        (state.daemon.phase === "cards" || state.daemon.phase === "form")
        ? { ...state, daemon: { phase: "form", kind: event.kind } }
        : state;
    case "submitted": {
      if (state.step !== "daemon" || state.daemon.phase !== "form") return state;
      return {
        ...state,
        daemon: {
          phase: "connecting",
          kind: state.daemon.kind,
          attemptId: event.attemptId ?? null,
          run: 1,
          outcome: CONNECTING,
        },
      };
    }
    case "stateChanged":
      return onStateChanged(state, event.outcome);
    case "providersChecked":
      if (state.step !== "provider" || state.providers !== "checking") return state;
      return event.show ? { ...state, providers: "list" } : leaveProviders(state);
    case "interestsEligibility":
      return { ...state, interests: { ...state.interests, eligible: event.eligible } };
    case "interestsEnded":
      // The only way out of the step (R8); an outcome sent elsewhere is not the step's.
      return state.step === "interests"
        ? { ...state, step: "summary", interests: { ...state.interests, outcome: event.outcome } }
        : state;
    case "retry": {
      const { daemon } = state;
      if (daemon.phase !== "connecting" || daemon.outcome.status !== "failed") return state;
      if (daemon.outcome.retry === null) return state;
      return { ...state, daemon: { ...daemon, run: daemon.run + 1, outcome: RETRYING } };
    }
    case "chooseAnother":
      // Only after a failure or a time limit, never during a wait (D27); the existing stage hands over instead.
      return canChooseAnother(state) ? { ...state, daemon: { phase: "cards" } } : state;
    case "finish":
      return state.step === "summary" ? { ...state, exit: "finished" } : state;
  }
}

/** "Choose another" (D21, D27): a failed new-stage attempt. */
export function canChooseAnother(state: OnboardingState): boolean {
  return (
    state.exit === null &&
    state.stage === "new" &&
    state.step === "daemon" &&
    state.daemon.phase === "connecting" &&
    state.daemon.outcome.status === "failed"
  );
}

/** The failed attempt's entry to remove on "Choose another" (O5), read before dispatching it. */
export function attemptToRemove(state: OnboardingState): string | null {
  return canChooseAnother(state) && state.daemon.phase === "connecting"
    ? state.daemon.attemptId
    : null;
}

/** Whether Retry is offered: a failure with an action to run. */
export function retryAction(state: OnboardingState): DaemonAction | null {
  if (state.exit !== null || state.daemon.phase !== "connecting") return null;
  return state.daemon.outcome.status === "failed" ? state.daemon.outcome.retry : null;
}

/** Whether Back is offered (D6, D27): the screens and the daemon choice before it is submitted. */
export function canGoBack(state: OnboardingState): boolean {
  if (state.exit !== null) return false;
  if (state.step === "welcome-1") return false;
  if (state.step === "daemon") return state.daemon.phase !== "connecting";
  return welcomeIndex(state.step) >= 0 || state.step === "persona";
}

// ---------------------------------------------------------------------------------------------
// The daemon step's outcome and actions
// ---------------------------------------------------------------------------------------------

/** O11: a direct address or a pairing link must open within 15 s of the first dial. */
export const DIAL_LIMIT_MS = 15_000;

/** A failure the transport reported with a code, which fails the step at once (a wrong password, a refused link). */
export interface TransportFailure {
  code:
    | DaemonFailure
    | "auth_failed"
    | "certificate_rejected"
    | "host_not_allowed"
    | RelayConnectReason;
  /** The words for the person. */
  message: string;
}

export interface DaemonOutcomeInput {
  /** The daemon card chosen; on the existing stage, the kind of the current entry. */
  kind: DaemonKind;
  /** `chosen`: the person picked this kind here, which agrees to install and start (P4). `existing`: nothing is installed or started for them. */
  mode: "chosen" | "existing";
  local: LocalDaemonState;
  remote: RemoteDaemonState;
  /** The `autoStartLocalDaemon` setting: the host starts a stopped local daemon itself. */
  autoStartLocal: boolean;
  connection: ConnectionState;
  /** `server_info` was received on the open connection. */
  handshake: boolean;
  /** A coded transport failure, or `null` (a socket that is retrying reports none). */
  transportError: TransportFailure | null;
  /**
   * Milliseconds on the run's clock; `null` while it does not run. The clock starts at the first
   * dial (an address, a link) or when the daemon is `running` without `open` (this machine, SSH), and
   * restarts with each run.
   */
  dialElapsedMs: number | null;
}

const CONNECTED: DaemonOutcome = { status: "connected" };

function waiting(text: string): DaemonOutcome {
  return { status: "waiting", text };
}

function failed(reason: string, retry: DaemonAction | null, detail?: string): DaemonOutcome {
  return detail === undefined
    ? { status: "failed", reason, retry }
    : { status: "failed", reason, detail, retry };
}

/** The outcome for a host call that rejected (`resolveCurrent`, an action, an add): its words, and what Retry runs. */
export function rejectedOutcome(code: DaemonFailure, retry: DaemonAction | null): DaemonOutcome {
  const view = daemonErrorView(code);
  return failed(view.message, retry, view.detail);
}

const CONNECT: DaemonAction = { target: "connect" };

function transportOutcome(error: TransportFailure): DaemonOutcome {
  return failed(error.message, CONNECT);
}

/**
 * A local or SSH daemon that is `running` and whose connection has not opened: the host has no limit
 * for this, so `DIAL_LIMIT_MS` from the moment it was running is the one, and "Choose another" cannot
 * stay missing for ever.
 */
function runningOutcome(input: DaemonOutcomeInput): DaemonOutcome {
  if (input.transportError) return transportOutcome(input.transportError);
  if (input.dialElapsedMs !== null && input.dialElapsedMs >= DIAL_LIMIT_MS) {
    return failed("The daemon is running but did not answer in time.", CONNECT);
  }
  return waiting("Connecting");
}

function localOutcome(input: DaemonOutcomeInput): DaemonOutcome {
  const { local } = input;
  const view = localStateView(local);
  switch (local.state) {
    case "failed":
      return failed(view.label, { target: "local", call: "start" }, local.output);
    case "outdated":
      return failed(view.label, { target: "local", call: "update" });
    case "unsupported":
      return failed(view.label, null);
    case "stopped":
      // Without the setting the onboarding starts it itself, the choice being the agreement; an
      // existing install's stopped daemon is today's behaviour: not reached (D26).
      if (input.autoStartLocal || input.mode === "chosen") return waiting("Starting the daemon");
      return failed(view.label, null);
    case "running":
      return runningOutcome(input);
    default:
      return waiting(view.label);
  }
}

const REMOTE_WAIT_TEXTS = {
  not_installed: "Installing the daemon on the host",
  outdated: "Updating the daemon on the host",
  stopped: "Starting the daemon",
} as const;

function runsInOnboarding(call: RemoteAction["call"] | undefined): call is DaemonRemoteCall {
  return call !== undefined && call !== "stop" && call !== "restart";
}

function remoteOutcome(input: DaemonOutcomeInput): DaemonOutcome {
  const { remote } = input;
  const view = remoteStateView(remote);
  switch (remote.state) {
    case "failed": {
      // A failed state's first action is a retry (start, refresh or install), never a Stop or a Restart.
      const call = view.actions[0]?.call;
      return failed(
        view.label,
        runsInOnboarding(call) ? { target: "remote", call } : null,
        remote.output,
      );
    }
    case "unsupported":
      return failed(view.label, null);
    case "not_installed":
    case "outdated":
    case "stopped":
      // Choosing SSH is the agreement to install, update and start (P4); an existing entry gets none.
      return input.mode === "chosen"
        ? waiting(REMOTE_WAIT_TEXTS[remote.state])
        : failed(view.label, null);
    case "unknown":
    case "checking":
      return waiting("Checking the host…");
    case "running":
      return runningOutcome(input);
    default:
      return waiting(view.label);
  }
}

function dialOutcome(input: DaemonOutcomeInput): DaemonOutcome {
  if (input.transportError) return transportOutcome(input.transportError);
  if (input.dialElapsedMs !== null && input.dialElapsedMs >= DIAL_LIMIT_MS) {
    return failed(
      input.kind === "relay"
        ? "The daemon did not answer through the relay in time."
        : "The daemon did not answer in time. Check the address and that it is running.",
      CONNECT,
    );
  }
  return waiting("Connecting");
}

/**
 * Where the daemon step is. Local and SSH fail by their own states (the host's limits: local start
 * 90 s, SSH check 60 s, unpack 120 s, start 90 s, a download without data 60 s), and, once the
 * daemon is `running`, by `DIAL_LIMIT_MS` without `open`; an address and a pairing link fail by a
 * coded transport error at once, or when `DIAL_LIMIT_MS` passed from the first dial without `open`
 * (O11).
 */
export function daemonOutcome(input: DaemonOutcomeInput): DaemonOutcome {
  if (input.connection === "open" && input.handshake) return CONNECTED;
  switch (input.kind) {
    case "local":
      return localOutcome(input);
    case "ssh":
      return remoteOutcome(input);
    case "direct":
    case "relay":
      return dialOutcome(input);
  }
}

/**
 * The action the onboarding runs by itself, once per run and state (P4): on an SSH host `not_installed`
 * installs, `outdated` updates, `stopped` starts, `unknown` (not looked at yet) is looked at once; a
 * running daemon whose connection is idle is connected to. A stopped local daemon is started when the
 * setting that would start it is off, since the choice is the agreement. Nothing runs after a coded
 * transport failure (Retry is the person's) or for an entry the person did not choose here, but for
 * the connect and the look at an unknown SSH state.
 */
export function daemonAutoAction(
  input: Pick<
    DaemonOutcomeInput,
    "kind" | "mode" | "local" | "remote" | "autoStartLocal" | "connection" | "transportError"
  >,
): DaemonAction | null {
  if (input.transportError) return null;
  const idle = input.connection === "idle";
  switch (input.kind) {
    case "local":
      if (input.local.state === "running" && idle) return CONNECT;
      if (input.local.state === "stopped" && input.mode === "chosen" && !input.autoStartLocal) {
        return { target: "local", call: "start" };
      }
      return null;
    case "ssh":
      switch (input.remote.state) {
        case "running":
          return idle ? CONNECT : null;
        case "not_installed":
          return input.mode === "chosen" ? { target: "remote", call: "install" } : null;
        case "outdated":
          return input.mode === "chosen" ? { target: "remote", call: "update" } : null;
        case "stopped":
          return input.mode === "chosen" ? { target: "remote", call: "start" } : null;
        case "unknown":
          return { target: "remote", call: "refresh" };
        default:
          return null;
      }
    case "direct":
    case "relay":
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// The provider step (P5)
// ---------------------------------------------------------------------------------------------

/**
 * Shown iff the daemon has the capability and every provider is a confirmed `configured: false`.
 * `true` and `"unknown"` (a probe that did not finish) skip it, as the empty-timeline nudge does; so
 * does a list with no provider, which has nothing to log in to.
 */
export function shouldShowProviderStep(
  providerAuth: boolean,
  providers: ProviderAuthInfo[] | undefined,
): boolean {
  if (providers === undefined || providers.length === 0) return false;
  return shouldShowProviderOnboardingNudge(providerAuth, providers);
}

// ---------------------------------------------------------------------------------------------
// The persona's plan (D10, D11, O12)
// ---------------------------------------------------------------------------------------------

export interface PersonaPlan {
  /** Viewer ids to turn on, through the viewer settings store. */
  viewersOn: readonly string[];
  /** Pack slugs to add to the daemon's selection. */
  packsAdded: readonly string[];
  /** The summary's label for the packs' row (R9); `null` when the plan adds none. */
  packLabel: string | null;
}

const PERSONA_PLANS: Record<Persona, PersonaPlan> = {
  coding: { viewersOn: [], packsAdded: [], packLabel: null },
  scientist: {
    viewersOn: ["molviewer"],
    packsAdded: ["science"],
    packLabel: "MolAgent science tools",
  },
};

/** "Coding" changes nothing; "Scientist" turns the molecule viewer on and adds `science`: additions only. */
export function personaPlan(persona: Persona): PersonaPlan {
  return PERSONA_PLANS[persona];
}

/** The selection to set: what the daemon has, plus the plan's packs, each once; `null` when nothing is added. */
export function packSelectionWith(
  selected: readonly string[],
  added: readonly string[],
): string[] | null {
  const missing = added.filter((slug) => !selected.includes(slug));
  return missing.length === 0 ? null : [...selected, ...missing];
}
