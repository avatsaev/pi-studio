/**
 * Tells the flow whether the research-interests step is entered (`swe/features/desktop-onboarding.md`
 * R2): the persona's plan adds packs, the daemon is connected and it advertises
 * `server_info.features.skillCategories`. The decision is `interests-step.ts#interestsEligibilityToSend`;
 * this binds it to the connection. A layout effect, so the answer is in before the provider step is left.
 */

import { useLayoutEffect } from "react";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { type OnboardingEvent, type OnboardingState } from "./onboarding-flow.js";
import { interestsEligibilityToSend } from "./interests-step.js";

export function useInterestsEligibility(
  flow: OnboardingState | null,
  dispatch: (event: OnboardingEvent) => void,
): void {
  const skillCategories = useConnectionStore((s) =>
    Boolean(s.serverInfo?.features?.["skillCategories"]),
  );
  useLayoutEffect(() => {
    if (flow === null) return;
    const eligible = interestsEligibilityToSend({ flow, skillCategories });
    if (eligible !== null) dispatch({ type: "interestsEligibility", eligible });
  }, [flow, skillCategories, dispatch]);
}
