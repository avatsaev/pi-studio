import { describe, expect, it } from "vitest";
import { WELCOME_STEPS, initialOnboardingState, onboardingReducer } from "./onboarding-flow.js";
import { welcomeMoves } from "./welcome-moves.js";

describe("welcomeMoves", () => {
  it("moves one screen with one event and further with a repeat", () => {
    expect(welcomeMoves("welcome-1", "welcome-2")).toEqual([{ type: "continue" }]);
    expect(welcomeMoves("welcome-4", "welcome-3")).toEqual([{ type: "back" }]);
    expect(welcomeMoves("welcome-1", "welcome-4")).toHaveLength(3);
    expect(welcomeMoves("welcome-5", "welcome-1")).toEqual(Array(4).fill({ type: "back" }));
  });

  it("does nothing for the same screen or a step that is not a welcome screen", () => {
    expect(welcomeMoves("welcome-3", "welcome-3")).toEqual([]);
    expect(welcomeMoves("persona", "welcome-5")).toEqual([]);
    expect(welcomeMoves("daemon", "welcome-1")).toEqual([]);
  });

  it("lands the reducer on the target from every screen to every screen", () => {
    for (const from of WELCOME_STEPS) {
      for (const target of WELCOME_STEPS) {
        const start = { ...initialOnboardingState("new"), step: from };
        const end = welcomeMoves(from, target).reduce(onboardingReducer, start);
        expect(end.step).toBe(target);
      }
    }
  });
});
