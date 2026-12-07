/**
 * The onboarding's state in a zustand store (`swe/features/desktop-onboarding.md` O9, O10, O6): the
 * flow reducer's state (`flow`, holding the chosen persona in `flow.persona` and the way out in
 * `flow.exit`), the host's `finish()` called once, and the hand-over to the workbench. In memory only;
 * it outlives the `Onboarding` component, so the persona is still readable after a D26 hand-over.
 *
 * The page's effects belong to the steps and the follower (162/t004, t005): they `dispatch` events,
 * read `flow`, call `finishHost()` when the chosen daemon's connection opened (O6) and apply the
 * persona (`persona-apply.ts`). This store only runs what is the frame's: `begin` (which also starts
 * a new persona run and a new science run), the existing stage's connection and the hand-over (which tells the persona run
 * the onboarding ended: the pack toast, and the D26 wait for the daemon).
 *
 * Nothing here is imported by the shell outside the lazy `Onboarding` chunk, so the browser bundle
 * does not load it.
 */

import { create } from "zustand";
import { getHost } from "../../host/install.js";
import { type AppName } from "../../host/types.js";
import { useUiStore } from "../../stores/ui-store.js";
import { useDaemonsStore } from "../daemons/daemons-store.js";
import { appNameOf, appTitleOf } from "./app-name.js";
import {
  type OnboardingEvent,
  type OnboardingRunStage,
  type OnboardingState,
  type Persona,
  initialOnboardingState,
  onboardingReducer,
} from "./onboarding-flow.js";
import { currentDaemonId, endPersonaRun, resetPersonaRun } from "./persona-apply.js";
import { useScienceWorkStore } from "./science-work-store.js";

interface OnboardingStoreState {
  /** `null` until `begin`. Kept after the hand-over. */
  flow: OnboardingState | null;
  /** The hand-over happened: the workbench replaces the onboarding. */
  ended: boolean;

  /**
   * Start a run at `stage`. A second call while a run exists does nothing (a development remount).
   * The existing stage connects to the current entry right away, as the flow's initial `connecting`
   * state expects (D20); the new stage connects to nothing until the daemon step chooses.
   */
  begin(stage: OnboardingRunStage): void;
  dispatch(event: OnboardingEvent): void;
  /**
   * `getHost().onboarding.finish()`, called once per run: later calls share the first call's promise
   * (its rejection included). The steps call it when the chosen daemon is connected (O6); the exit
   * calls it too, so the D26 hand-over and a finish that came first are the same single call.
   */
  finishHost(): Promise<void>;
  /**
   * Stores the persona's app name through the host (N2), once per run. The steps call it with
   * `finishHost`, when the chosen daemon is connected: that is when the host records "done", so a
   * quit after it must not lose the name. The exit shows the name and stores it again only when this
   * call failed. A failure is logged, never thrown.
   */
  recordAppName(persona: Persona): Promise<void>;
}

/** The first `finishHost` call of this run. */
let finishCall: Promise<void> | null = null;

/** The app-name call of this run that has not failed. */
let appNameCall: Promise<void> | null = null;

const INITIAL = { flow: null, ended: false };

export const useOnboardingStore = create<OnboardingStoreState>()((set, get) => ({
  ...INITIAL,

  begin(stage) {
    if (get().flow !== null) return;
    resetPersonaRun();
    useScienceWorkStore.getState().reset();
    appNameCall = null;
    set({ flow: initialOnboardingState(stage), ended: false });
    if (stage === "existing") void useDaemonsStore.getState().connectCurrent();
  },

  dispatch(event) {
    const before = get().flow;
    if (before === null) return;
    const after = onboardingReducer(before, event);
    if (after === before) return;
    set({ flow: after });
    if (before.exit === null && after.exit !== null) void handOver(after.exit, after.persona);
  },

  finishHost() {
    finishCall ??= callHostFinish();
    return finishCall;
  },

  async recordAppName(persona) {
    try {
      await persistAppName(appNameOf(persona));
    } catch (error) {
      console.warn(`onboarding: storing the app name "${appNameOf(persona)}" failed`, error);
    }
  },
}));

function callHostFinish(): Promise<void> {
  const onboarding = getHost().onboarding;
  return onboarding
    ? onboarding.finish()
    : Promise.reject(new Error("The host has no onboarding member."));
}

/** One host call per run; a failed one is forgotten, so the next caller tries again. */
function persistAppName(name: AppName): Promise<void> {
  if (appNameCall === null) {
    const onboarding = getHost().onboarding;
    const call = onboarding
      ? onboarding.setAppName(name)
      : Promise.reject(new Error("The host has no onboarding member."));
    appNameCall = call.catch((error: unknown) => {
      appNameCall = null;
      throw error;
    });
  }
  return appNameCall;
}

/**
 * Stores the persona's app name through the host (unless the steps already did) and, once it
 * resolved, shows it in the toolbar (N2, N3). A failure is logged: the onboarding ends all the same,
 * with the name it had.
 */
async function applyAppName(persona: Persona): Promise<void> {
  const name = appNameOf(persona);
  try {
    await persistAppName(name);
    useUiStore.getState().setAppTitle(appTitleOf(name));
  } catch (error) {
    console.warn(`onboarding: storing the app name "${name}" failed`, error);
  }
}

/**
 * Records "done" (O6) and the persona's app name (N2), then ends the onboarding: the Daemons
 * dialog's flag is cleared, unless the onboarding ends on the D26 hand-over, which opens it for the
 * daemon that could not be reached and keeps the persona waiting for that daemon. A `finish` that
 * fails does not keep the person in the onboarding: the host did not record "done", so the next
 * launch shows it again.
 */
async function handOver(exit: "finished" | "handover", persona: Persona): Promise<void> {
  endPersonaRun(exit, persona, currentDaemonId());
  try {
    await useOnboardingStore.getState().finishHost();
  } catch {
    // Handed over regardless; see above.
  }
  await applyAppName(persona);
  const daemons = useDaemonsStore.getState();
  if (exit === "handover") daemons.openScreen();
  else daemons.closeScreen();
  useOnboardingStore.setState({ ended: true });
}

/** Back to the initial state, for tests. */
export function resetOnboardingStoreForTests(): void {
  finishCall = null;
  appNameCall = null;
  resetPersonaRun();
  useScienceWorkStore.getState().reset();
  useOnboardingStore.setState({ ...INITIAL });
}
