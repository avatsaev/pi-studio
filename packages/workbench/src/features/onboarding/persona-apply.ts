/**
 * Applies the chosen persona to the onboarding's daemon (`swe/features/desktop-onboarding.md` O12, § Behavior
 * apply; grill D11, D13, D26, P7). "Scientist" first turns the molecule viewer on through the viewer
 * settings store, then adds `science` to the pack selection through `pack-install-store.ts`; "Coding"
 * sends nothing. The two are independent (P7): a failed install leaves the viewer on.
 *
 * The persona is applied once per run, once the daemon is connected and the persona step is behind
 * the person: on the existing stage the connection opens while the screens are read, before the
 * persona was chosen. An existing install whose daemon could not be reached (D26) hands over to the
 * workbench; the persona is applied if that same daemon connects later in the run.
 *
 * Neither the viewer settings boot nor the provider list is mounted while the onboarding shows, so the
 * viewer store is hydrated here, from the open connection. No React; the follower
 * (`use-daemon-step.ts`) and the onboarding store (`onboarding-store.ts`) are the callers.
 */

import { type ConnectionState, type PiStudioClient } from "@av-pi-studio/client";
import { type ServerInfoPayload } from "@av-pi-studio/protocol";
import { getHost } from "../../host/install.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { useViewerSettingsStore } from "../../viewer-plugins/viewer-settings-store.js";
import {
  type OnboardingState,
  type OnboardingStep,
  type Persona,
  personaPlan,
} from "./onboarding-flow.js";
import { usePackInstallStore } from "./pack-install-store.js";

/** The steps after the persona has been chosen; the interests step waits for the pack request this starts. */
const AFTER_PERSONA: readonly OnboardingStep[] = ["daemon", "provider", "interests", "summary"];

/**
 * The persona to apply now: the chosen daemon is connected and the persona step is past; `null`
 * otherwise (the flow keeps its outcome after a hand-over, which is not a connection).
 */
export function personaDue(flow: OnboardingState): Persona | null {
  if (flow.exit !== null) return null;
  if (flow.daemon.phase !== "connecting" || flow.daemon.outcome.status !== "connected") return null;
  return AFTER_PERSONA.includes(flow.step) ? flow.persona : null;
}

/** Whether the persona sends anything at all. */
function personaChanges(persona: Persona): boolean {
  const plan = personaPlan(persona);
  return plan.viewersOn.length > 0 || plan.packsAdded.length > 0;
}

/** The registry's current entry, or `null` (no registry, nothing current). */
export function currentDaemonId(): string | null {
  return getHost().daemons?.snapshot().currentId ?? null;
}

/** What the watch reads of the connection store. */
interface ConnectionView {
  status: ConnectionState;
  client: PiStudioClient | null;
  serverInfo: ServerInfoPayload | null;
}

/** This run's state: whether the persona was applied, and the watch for a daemon that is not connected yet. */
let applied = false;
let stopWatching: (() => void) | null = null;

function stopWatch(): void {
  stopWatching?.();
  stopWatching = null;
}

/** A new run: the persona is not applied, nothing is watched, and the pack request is forgotten. */
export function resetPersonaRun(): void {
  stopWatch();
  applied = false;
  usePackInstallStore.getState().reset();
}

/**
 * Applies `persona` once per run, as soon as the connection is open to `daemonId` (`null`: whichever
 * daemon is connected). A call while this run applied it or already waits does nothing.
 */
export function applyPersonaWhenConnected(persona: Persona, daemonId: string | null): void {
  if (applied || stopWatching !== null || !personaChanges(persona)) return;

  const check = (state: ConnectionView): boolean => {
    const { client } = state;
    if (state.status !== "open" || client === null || state.serverInfo === null) return false;
    if (daemonId !== null && currentDaemonId() !== daemonId) return false;
    stopWatch();
    applied = true;
    void runPersona(persona, client);
    return true;
  };
  if (check(useConnectionStore.getState())) return;
  stopWatching = useConnectionStore.subscribe((state) => void check(state));
}

/** The onboarding ended: a pack request that settles from now on gives a toast; a D26 hand-over keeps watching. */
export function endPersonaRun(
  exit: "finished" | "handover",
  persona: Persona,
  daemonId: string | null,
): void {
  usePackInstallStore.getState().markEnded();
  if (exit === "handover") applyPersonaWhenConnected(persona, daemonId);
}

async function runPersona(persona: Persona, client: PiStudioClient): Promise<void> {
  const plan = personaPlan(persona);
  for (const viewer of plan.viewersOn) await enableViewer(viewer);
  if (plan.packsAdded.length > 0) {
    await usePackInstallStore.getState().start(client, plan.packsAdded);
  }
}

/** On, through the store the Viewers panel uses; nothing is sent to a daemon without the capability or with the viewer already on. */
async function enableViewer(id: string): Promise<void> {
  await useViewerSettingsStore.getState().hydrate();
  const viewers = useViewerSettingsStore.getState();
  if (!viewers.capable || viewers.isViewerEnabled(id)) return;
  await viewers.setEnabled(id, true);
}
