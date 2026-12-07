/**
 * The daemon step's effects (`swe/features/desktop-onboarding.md` § Behavior, daemon step; O4–O6, O10,
 * O11): the follower that turns the host's states, the connection and the clock into the flow's
 * `stateChanged`, runs the automatic action of each state once, and on `open` records the attempt as
 * connected and the onboarding as done, then applies the persona; and the actions behind the step's buttons (choose "This
 * machine", add an entry and make it current, Retry, "Choose another"). What each decides is
 * `onboarding-flow.ts` and `daemon-step.ts`; this runs it against the host.
 *
 * The follower is mounted by `Onboarding` for the whole run, not by the step: the existing stage
 * connects while the welcome screens are read, and its outcome must be followed then.
 */

import { useEffect, useRef, useState } from "react";
import { getHost } from "../../host/install.js";
import { type DaemonEntryView } from "../../host/types.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { daemonFailureOf } from "../daemons/daemon-presentation.js";
import {
  type ActionOutcome,
  runLocalAction,
  runRemoteAction,
} from "../daemons/daemons-screen-actions.js";
import { useDaemonsStore } from "../daemons/daemons-store.js";
import { useDaemons } from "../daemons/use-daemons.js";
import {
  type FollowInput,
  autoActionKey,
  currentKind,
  daemonStateKey,
  dialClockRunning,
  followedOutcome,
  staleFailureKey,
  transportFailureOf,
} from "./daemon-step.js";
import {
  type DaemonAction,
  type DaemonKind,
  type DaemonOutcome,
  type OnboardingEvent,
  type OnboardingState,
  DIAL_LIMIT_MS,
  attemptToRemove,
  canChooseAnother,
  daemonAutoAction,
  rejectedOutcome,
  retryAction,
} from "./onboarding-flow.js";
import { useOnboardingStore } from "./onboarding-store.js";
import { applyPersonaWhenConnected, currentDaemonId, personaDue } from "./persona-apply.js";

// ---------------------------------------------------------------------------------------------
// The follower
// ---------------------------------------------------------------------------------------------

/** What the follower remembers of the current run. */
interface RunMemory {
  /** The state of a daemon that was failed when the run began: that failure is the previous run's until the state changes. */
  staleKey: string | null;
  /** The automatic actions this run did, by `autoActionKey`. */
  fired: Set<string>;
}

/**
 * Follows the daemon the flow waits for: dispatches its outcome as `stateChanged`, runs the
 * automatic action of each state once per run, and on `open` with `server_info` clears the attempt
 * and calls the host's `finish()` (O6, D16). Mount it once, for the whole onboarding.
 */
export function useDaemonFollower(
  flow: OnboardingState | null,
  dispatch: (event: OnboardingEvent) => void,
): void {
  const snapshot = useDaemons();
  const status = useConnectionStore((s) => s.status);
  const handshake = useConnectionStore((s) => s.serverInfo !== null);
  const error = useConnectionStore((s) => s.error);
  const errorReason = useConnectionStore((s) => s.errorReason);
  const rejection = useDaemonsStore((s) => s.error);

  const daemon =
    flow !== null && flow.exit === null && flow.daemon.phase === "connecting" ? flow.daemon : null;
  const waitingFor = daemon !== null && daemon.outcome.status !== "connected" ? daemon : null;
  const runKey = waitingFor === null ? null : `${waitingFor.attemptId ?? ""}:${waitingFor.run}`;

  const kind: DaemonKind | null =
    waitingFor === null || snapshot === null ? null : (waitingFor.kind ?? currentKind(snapshot));
  const followable = waitingFor !== null && snapshot !== null;

  // The 15 s clock: runs from the first dial (an address, a link) or from `running` (this machine,
  // SSH), restarts with each run, and stops when the connection opens.
  const base = {
    mode: flow?.stage === "new" ? ("chosen" as const) : ("existing" as const),
    local: snapshot?.local ?? { state: "checking" as const },
    remote: snapshot?.remote ?? { state: "unknown" as const },
    autoStartLocal: snapshot?.settings.autoStartLocalDaemon ?? true,
    connection: status,
    handshake,
    transportError: transportFailureOf({ status, error, errorReason }),
  };
  const clockRunning = followable && kind !== null && dialClockRunning({ ...base, kind });
  const [expiredRun, setExpiredRun] = useState<string | null>(null);
  useEffect(() => {
    if (!clockRunning) return;
    const timer = setTimeout(() => setExpiredRun(runKey), DIAL_LIMIT_MS);
    return () => {
      clearTimeout(timer);
      setExpiredRun(null);
    };
  }, [clockRunning, runKey]);
  const dialElapsedMs = !clockRunning ? null : expiredRun === runKey ? DIAL_LIMIT_MS : 0;

  const input: FollowInput = { ...base, kind, rejection, dialElapsedMs };
  const outcome: DaemonOutcome | null = followable ? followedOutcome(input) : null;

  const memory = useRef<RunMemory | null>(null);
  // The latest values, read by the effects below.
  const latest = useRef({ input, outcome, waitingFor, dispatch });
  latest.current = { input, outcome, waitingFor, dispatch };

  // A new run (the choice, a Retry) forgets the last one's actions. A daemon that is already failed
  // at that moment (a download that failed in an earlier attempt) is not this run's failure.
  useEffect(() => {
    if (runKey === null) {
      memory.current = null;
      return;
    }
    const { input: now, outcome: current } = latest.current;
    const stateKey = daemonStateKey(now);
    const failedAtStart = current?.status === "failed" && now.mode === "chosen" && stateKey !== "";
    memory.current = { staleKey: failedAtStart ? stateKey : null, fired: new Set() };
  }, [runKey]);

  // The outcome. A failure the daemon's state still shows from before the run began waits for a
  // change: once the state has left it, the same failure again is this run's.
  const outcomeKey = JSON.stringify(outcome);
  const stateKey = daemonStateKey(input);
  useEffect(() => {
    const now = latest.current;
    if (memory.current !== null) {
      memory.current.staleKey = staleFailureKey(memory.current.staleKey, stateKey);
    }
    if (now.outcome === null || now.waitingFor === null) return;
    if (now.outcome.status === "failed" && memory.current?.staleKey === stateKey) return;
    now.dispatch({ type: "stateChanged", outcome: now.outcome });
    if (now.outcome.status === "connected") void recordConnected(now.waitingFor.attemptId);
  }, [outcomeKey, stateKey, runKey]);

  // The automatic action of the state, once per run (P4). A start of the local daemon is the
  // choice's own call, so the setting is taken as on here. None after a failure: Retry is the person's.
  const action =
    followable &&
    kind !== null &&
    outcome?.status === "waiting" &&
    waitingFor.outcome.status !== "failed"
      ? daemonAutoAction({ ...base, kind, autoStartLocal: true })
      : null;
  const actionKey =
    action === null || kind === null ? null : autoActionKey(action, { ...base, kind });
  useEffect(() => {
    if (action === null || actionKey === null || memory.current === null) return;
    if (memory.current.fired.has(actionKey)) return;
    memory.current.fired.add(actionKey);
    void runDaemonAction(action).then((code) => {
      if (code === null) return;
      latest.current.dispatch({ type: "stateChanged", outcome: rejectedOutcome(code, action) });
    });
  }, [actionKey, runKey]);

  // The persona (O12), once the chosen daemon is connected and the persona step is behind the person:
  // the viewer, then the pack request, in the background. The finish call is `recordConnected`'s.
  const persona = flow === null ? null : personaDue(flow);
  useEffect(() => {
    if (persona !== null) applyPersonaWhenConnected(persona, currentDaemonId());
  }, [persona]);
}

/** O6, D16: the attempt connected, so it is not removed at the next start, and the onboarding is done (N2: and the app name is stored). */
async function recordConnected(attemptId: string | null): Promise<void> {
  if (attemptId !== null) {
    try {
      await getHost().onboarding?.setAttempt(null);
    } catch {
      // `finish()` drops the attempt too.
    }
  }
  try {
    await useOnboardingStore.getState().finishHost();
  } catch {
    // The hand-over at the end handles a `finish` that failed.
  }
  // With "done" recorded, a quit before the exit would keep the app name it had for good.
  const persona = useOnboardingStore.getState().flow?.persona;
  if (persona !== undefined) await useOnboardingStore.getState().recordAppName(persona);
}

// ---------------------------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------------------------

/** Runs a `DaemonAction` against the host: the failure code it came to, or `null`. */
export async function runDaemonAction(action: DaemonAction): Promise<ActionOutcome> {
  if (action.target === "connect") {
    // Rejections are recorded in the daemons store, which the follower reads.
    await useDaemonsStore.getState().connectCurrent();
    return null;
  }
  const daemons = getHost().daemons;
  if (!daemons) return "unexpected";
  return action.target === "local"
    ? runLocalAction(daemons, action.call)
    : runRemoteAction(daemons, action.call);
}

/** A new run must not see the last one's connection, or the code a refused dial left. */
function clearConnection(): void {
  useConnectionStore.getState().disconnect();
  useDaemonsStore.getState().setError(null);
}

/** A run that could not begin: the step shows the failure, with "Choose another" and the attempt's entry to remove. */
function failRun(attemptId: string | undefined, error: unknown): void {
  const { dispatch } = useOnboardingStore.getState();
  dispatch({ type: "submitted", ...(attemptId === undefined ? {} : { attemptId }) });
  dispatch({ type: "stateChanged", outcome: rejectedOutcome(daemonFailureOf(error), null) });
}

/** A "This machine" confirmation is in flight: a second Enter or press is the same choice. */
let localSubmitting = false;

/**
 * "This machine" confirmed: make "local" current, then start the daemon itself. The launch probe is
 * skipped while the stage is new, so the state stays `checking` and nothing else would start it; a
 * running daemon is adopted by the same start. The follower connects once it runs.
 */
export async function submitLocal(): Promise<void> {
  if (localSubmitting) return;
  localSubmitting = true;
  try {
    await beginLocal();
  } finally {
    localSubmitting = false;
  }
}

async function beginLocal(): Promise<void> {
  const { onboarding, daemons } = getHost();
  if (!onboarding || !daemons) return failRun(undefined, null);
  clearConnection();
  try {
    await onboarding.select("local");
  } catch (error) {
    return failRun(undefined, error);
  }
  useOnboardingStore.getState().dispatch({ type: "submitted" });
  const start: DaemonAction = { target: "local", call: "start" };
  const code = await runDaemonAction(start);
  if (code !== null) {
    useOnboardingStore
      .getState()
      .dispatch({ type: "stateChanged", outcome: rejectedOutcome(code, start) });
  }
}

/**
 * The form added an entry: record it as the attempt, make it current, then wait for it. An address or
 * a link is dialed here; an SSH host is looked at, installed and started by the follower, which
 * connects once the daemon runs.
 */
export async function submitAttempt(
  kind: Exclude<DaemonKind, "local">,
  added: DaemonEntryView | undefined,
): Promise<void> {
  const { onboarding } = getHost();
  if (!onboarding || added === undefined) return failRun(added?.id, null);
  clearConnection();
  try {
    await onboarding.setAttempt(added.id);
    await onboarding.select(added.id);
  } catch (error) {
    return failRun(added.id, error);
  }
  useOnboardingStore.getState().dispatch({ type: "submitted", attemptId: added.id });
  if (kind !== "ssh") void useDaemonsStore.getState().connectCurrent();
}

/** Retry (D21): the failed outcome's action, in a new run. */
export function retryDaemon(): void {
  const { flow, dispatch } = useOnboardingStore.getState();
  const action = flow === null ? null : retryAction(flow);
  if (action === null) return;
  dispatch({ type: "retry" });
  clearConnection();
  void runDaemonAction(action).then((code) => {
    if (code !== null) {
      useOnboardingStore
        .getState()
        .dispatch({ type: "stateChanged", outcome: rejectedOutcome(code, action) });
    }
  });
}

/**
 * "Choose another" (D21, D27, O5): close the connection, remove the failed attempt's entry and clear
 * the attempt, then back to the cards. An entry that could not be removed stays recorded as the
 * attempt, so the app removes it at its next start.
 */
export async function chooseAnotherDaemon(): Promise<void> {
  const { flow, dispatch } = useOnboardingStore.getState();
  if (flow === null || !canChooseAnother(flow)) return;
  const attemptId = attemptToRemove(flow);
  clearConnection();
  if (attemptId !== null) await removeAttempt(attemptId);
  dispatch({ type: "chooseAnother" });
}

async function removeAttempt(id: string): Promise<void> {
  const { daemons, onboarding } = getHost();
  try {
    await daemons?.remove(id);
  } catch (error) {
    if (daemonFailureOf(error) !== "not_found") return;
  }
  try {
    await onboarding?.setAttempt(null);
  } catch {
    // The app clears a stale attempt when it removes the entry at its next start.
  }
}
