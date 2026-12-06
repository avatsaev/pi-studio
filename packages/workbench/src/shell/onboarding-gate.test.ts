import { describe, expect, it } from "vitest";
import { type HostOnboarding, type OnboardingStage } from "../host/types.js";
import { createTestHost } from "../test/test-host.js";
import { onboardingRunStage } from "./onboarding-gate.js";

function onboardingAt(stage: OnboardingStage): HostOnboarding {
  return {
    current: () => ({ stage, forced: false }),
    setAttempt: async () => {},
    select: async () => {},
    finish: async () => {},
    setAppName: async () => {},
    onTourRequest: () => () => {},
  };
}

describe("onboardingRunStage", () => {
  it("shows no onboarding on a host without the member (the browser)", () => {
    expect(onboardingRunStage(createTestHost())).toBeNull();
  });

  it("shows none when the stage is done: today's behaviour", () => {
    expect(onboardingRunStage(createTestHost({ onboarding: onboardingAt("done") }))).toBeNull();
  });

  it("runs the stage the host reports otherwise", () => {
    expect(onboardingRunStage(createTestHost({ onboarding: onboardingAt("new") }))).toBe("new");
    expect(onboardingRunStage(createTestHost({ onboarding: onboardingAt("existing") }))).toBe(
      "existing",
    );
  });
});
