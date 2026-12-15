/**
 * The registry of the onboarding's non-welcome steps. The frame (`Onboarding`) looks the current
 * step up here and renders it; a step renders its own `StepFrame`.
 */

import { DaemonStep } from "./DaemonStep.js";
import { InterestsStep } from "./InterestsStep.js";
import { type OnboardingStep, type WelcomeStep } from "./onboarding-flow.js";
import { PersonaStep } from "./PersonaStep.js";
import { ProviderStep } from "./ProviderStep.js";
import { type StepComponent } from "./step-props.js";
import { SummaryStep } from "./SummaryStep.js";

type FramedStep = Exclude<OnboardingStep, WelcomeStep>;

export const STEP_COMPONENTS: Record<FramedStep, StepComponent> = {
  persona: PersonaStep,
  daemon: DaemonStep,
  provider: ProviderStep,
  interests: InterestsStep,
  summary: SummaryStep,
};
