/**
 * Tells the flow whether the science step may be entered (`swe/features/desktop-onboarding.md` S2): the
 * answer of `science-step.ts#scienceEligible` over the flow, the connection's `extensionUi` capability
 * and `server_info.homeDir`, dispatched as `scienceEligibility` whenever it changes while the flow is
 * on the daemon or provider step. Mounted by `Onboarding` for the whole run, like the follower.
 *
 * A layout effect, so the answer is in the flow before any passive effect of the provider step can
 * leave it: a daemon without provider login makes that step move on at its first effect.
 */

import { useLayoutEffect } from "react";
import { useHomeDir } from "../../hooks/use-home-dir.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { type OnboardingEvent, type OnboardingState } from "./onboarding-flow.js";
import { scienceEligibilityToSend } from "./science-step.js";

export function useScienceEligibility(
  flow: OnboardingState | null,
  dispatch: (event: OnboardingEvent) => void,
): void {
  const extensionUi = useConnectionStore((s) => s.client?.extensionUiAvailable() ?? false);
  const homeDir = useHomeDir();
  const answer = flow === null ? null : scienceEligibilityToSend({ flow, extensionUi, homeDir });

  useLayoutEffect(() => {
    if (answer !== null) dispatch({ type: "scienceEligibility", eligible: answer });
  }, [answer, dispatch]);
}
