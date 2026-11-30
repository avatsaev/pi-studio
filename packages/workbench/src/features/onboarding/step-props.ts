import { type ComponentType } from "react";
import { type OnboardingEvent, type OnboardingState } from "./onboarding-flow.js";

/** What every non-welcome step component receives: the flow's state and its dispatch. */
export interface StepProps {
  flow: OnboardingState;
  dispatch(event: OnboardingEvent): void;
}

export type StepComponent = ComponentType<StepProps>;
