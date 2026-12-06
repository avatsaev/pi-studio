/**
 * Onboarding — the window's content in place of the shell while the host says the stage is not
 * `"done"` (`swe/features/desktop-onboarding.md` O9, O10, D17). `Workbench` lazy-loads it, so the
 * browser bundle never loads it. The shell, `WorkbenchBoot` (`useConnectionBoot`, `useResumeSignal`)
 * and the daemon lifecycle reactions are not mounted while it shows: nothing connects and no
 * daemon starts until a daemon is chosen (the existing stage connects when it begins, D20).
 *
 * The welcome screens are `WelcomeScreens` (their own keys); every other step is a component of
 * `STEP_COMPONENTS` rendering a `StepFrame`. The hand-over is the store's: when the flow exits and
 * the host's `finish()` has settled, `onEnd` tells `Workbench` to mount the shell.
 */

import { useEffect } from "react";
import { useScienceLeftovers } from "../../hooks/use-science-leftovers.js";
import { type OnboardingRunStage, WELCOME_STEPS } from "./onboarding-flow.js";
import { useOnboardingStore } from "./onboarding-store.js";
import { STEP_COMPONENTS } from "./onboarding-steps.js";
import { useDaemonFollower } from "./use-daemon-step.js";
import { useScienceEligibility } from "./use-science-eligibility.js";
import { welcomeMoves } from "./welcome-moves.js";
import { WelcomeScreens } from "./WelcomeScreens.js";
import styles from "./Onboarding.module.css";

export interface OnboardingProps {
  stage: OnboardingRunStage;
  /** The hand-over finished: render the workbench. */
  onEnd(): void;
}

export function Onboarding({ stage, onEnd }: OnboardingProps) {
  const flow = useOnboardingStore((s) => s.flow);
  const ended = useOnboardingStore((s) => s.ended);
  const dispatch = useOnboardingStore((s) => s.dispatch);

  useEffect(() => {
    useOnboardingStore.getState().begin(stage);
  }, [stage]);

  useEffect(() => {
    if (ended) onEnd();
  }, [ended, onEnd]);

  // Follows the daemon the flow waits for, on every step: the existing stage connects while the
  // welcome screens are read.
  useDaemonFollower(flow, dispatch);

  // Tells the flow whether the science step is entered; before the provider step can be left.
  useScienceEligibility(flow, dispatch);

  // Deletes the science step's temporary agents a closed window left behind, on each open.
  useScienceLeftovers();

  if (flow === null) return null;

  const welcomeStep = WELCOME_STEPS.find((step) => step === flow.step);
  if (welcomeStep !== undefined) {
    return (
      <div className={styles.root}>
        <WelcomeScreens
          step={welcomeStep}
          onStep={(target) => {
            for (const event of welcomeMoves(flow.step, target)) dispatch(event);
          }}
          onFinish={() => dispatch({ type: "continue" })}
          onSkip={() => dispatch({ type: "skipIntro" })}
        />
      </div>
    );
  }

  const Step = STEP_COMPONENTS[flow.step as keyof typeof STEP_COMPONENTS];
  return (
    <div className={styles.root}>
      <Step flow={flow} dispatch={dispatch} />
    </div>
  );
}
