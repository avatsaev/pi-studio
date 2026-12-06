/**
 * The science step's decisions (`swe/features/desktop-onboarding.md` S2–S6, S9; grill D28, D32), as
 * pure functions: whether the step is entered, what the page dispatches about it, and what the step
 * shows or does for the pack's install and the runner's phase (`science-work-store.ts`). The component
 * (`ScienceStep.tsx`) and the eligibility hook (`use-science-eligibility.ts`) bind them. No React.
 */

import { type OnboardingState, type ScienceOutcome } from "./onboarding-flow.js";
import { type SciencePhase } from "./science-work-store.js";
import { type PackRequestView, scienceWait } from "./summary-step.js";

/** What S2 reads besides the flow: the connection's `extensionUi` capability and `server_info.homeDir`. */
export interface ScienceEligibilityInput {
  flow: OnboardingState;
  extensionUi: boolean;
  homeDir: string | null;
}

/**
 * S2: persona "Scientist", the onboarding's daemon connected (never after the exit: a D26 hand-over is
 * not a connection), the daemon advertises `extensionUi`, and its home folder is known.
 */
export function scienceEligible({ flow, extensionUi, homeDir }: ScienceEligibilityInput): boolean {
  return (
    flow.persona === "scientist" &&
    flow.exit === null &&
    flow.daemon.phase === "connecting" &&
    flow.daemon.outcome.status === "connected" &&
    extensionUi &&
    homeDir !== null &&
    homeDir !== ""
  );
}

/**
 * The `scienceEligibility` answer to dispatch now, or `null` when there is nothing to send: the flow
 * already holds the answer, or it is past the provider step (which is where the answer is used; a
 * connection that drops during the science step does not take the step away, S9).
 */
export function scienceEligibilityToSend(input: ScienceEligibilityInput): boolean | null {
  const { flow } = input;
  if (flow.step !== "daemon" && flow.step !== "provider") return null;
  const eligible = scienceEligible(input);
  return eligible === flow.science.eligible ? null : eligible;
}

/** What the step does and shows. */
export type ScienceStepPlan =
  /** The pack is installing (S3): the wait, with no buttons. */
  | { kind: "installing"; text: string }
  /** Nothing is left to run or the run ended: dispatch `scienceEnded` with the outcome. */
  | { kind: "end"; outcome: ScienceOutcome }
  /** The pack is installed and no run began: call the runner, once. */
  | { kind: "start"; text: string }
  /** The runner is going: the agent's current dialog, or `text` while none is pending. */
  | { kind: "run"; text: string };

const INSTALLING_TEXT = "Installing science tools…";

const RUN_TEXTS: Record<Exclude<SciencePhase, "idle" | "ended">, string> = {
  starting: "Starting MolAgent…",
  asking: "Waiting for MolAgent…",
  ending: "Finishing…",
};

/**
 * The step's plan from the pack request, the runner's phase and its outcome. A run that has begun or
 * ended decides first; before that the pack decides: still installing (S3), failed (S4: `unavailable`)
 * or installed (start the run, S5).
 */
export function scienceStepPlan(
  pack: PackRequestView,
  phase: SciencePhase,
  outcome: ScienceOutcome | null,
): ScienceStepPlan {
  if (phase === "ended") return { kind: "end", outcome: outcome ?? "failed" };
  if (phase !== "idle") return { kind: "run", text: RUN_TEXTS[phase] };
  switch (scienceWait(pack)) {
    case "installing":
      return { kind: "installing", text: INSTALLING_TEXT };
    case "failed":
      return { kind: "end", outcome: "unavailable" };
    case "ready":
      return { kind: "start", text: RUN_TEXTS.starting };
  }
}
