import {
  type OnboardingEvent,
  type OnboardingStep,
  type WelcomeStep,
  WELCOME_STEPS,
} from "./onboarding-flow.js";

/**
 * The flow's events that take the welcome screens from `from` to `target`. The reducer has no jump:
 * a dot or an arrow key one screen away is one `continue` or `back`, a dot further away repeats it.
 * Nothing when `from` is not a welcome screen or is `target`.
 */
export function welcomeMoves(from: OnboardingStep, target: WelcomeStep): OnboardingEvent[] {
  const at = (WELCOME_STEPS as readonly OnboardingStep[]).indexOf(from);
  if (at < 0) return [];
  const distance = WELCOME_STEPS.indexOf(target) - at;
  const event: OnboardingEvent = { type: distance > 0 ? "continue" : "back" };
  return Array.from({ length: Math.abs(distance) }, () => event);
}
