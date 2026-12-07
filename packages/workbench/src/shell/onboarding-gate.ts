import { type OnboardingRunStage } from "../features/onboarding/onboarding-flow.js";
import { type WorkbenchHost } from "../host/types.js";

/**
 * The stage the onboarding runs in, or `null` when the workbench shows the shell as before: a host
 * with no `onboarding` member (the browser) and a stage `"done"` (`swe/features/desktop-onboarding.md`
 * O9). Read once when the workbench mounts: the host turns `"done"` as soon as the chosen daemon is
 * connected (O6), while the onboarding still has its provider and summary steps to show.
 */
export function onboardingRunStage(
  host: Pick<WorkbenchHost, "onboarding">,
): OnboardingRunStage | null {
  const stage = host.onboarding?.current().stage;
  return stage === undefined || stage === "done" ? null : stage;
}
