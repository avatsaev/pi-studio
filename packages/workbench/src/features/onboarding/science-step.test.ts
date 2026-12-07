import { type ExtensionPacksListResponse } from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";
import {
  type OnboardingState,
  type OnboardingStep,
  type ScienceOutcome,
  initialOnboardingState,
} from "./onboarding-flow.js";
import {
  type ScienceEligibilityInput,
  scienceEligibilityToSend,
  scienceEligible,
  scienceStepPlan,
} from "./science-step.js";
import { type SciencePhase } from "./science-work-store.js";
import { type PackRequestView } from "./summary-step.js";

function flowAt(step: OnboardingStep, over: Partial<OnboardingState> = {}): OnboardingState {
  return {
    ...initialOnboardingState("new"),
    step,
    persona: "scientist",
    daemon: {
      phase: "connecting",
      kind: "local",
      attemptId: null,
      run: 1,
      outcome: { status: "connected" },
    },
    ...over,
  };
}

function input(over: Partial<ScienceEligibilityInput> = {}): ScienceEligibilityInput {
  return { flow: flowAt("provider"), extensionUi: true, homeDir: "/home/ada", ...over };
}

describe("scienceEligible (S2)", () => {
  it("holds for a scientist on a connected daemon with extensionUi and a known home folder", () => {
    expect(scienceEligible(input())).toBe(true);
  });

  it("fails for the coding persona", () => {
    expect(scienceEligible(input({ flow: flowAt("provider", { persona: "coding" }) }))).toBe(false);
  });

  it("fails without extensionUi or without a known home folder", () => {
    expect(scienceEligible(input({ extensionUi: false }))).toBe(false);
    expect(scienceEligible(input({ homeDir: null }))).toBe(false);
    expect(scienceEligible(input({ homeDir: "" }))).toBe(false);
  });

  it("fails for a daemon that is not connected, and after the exit (a D26 hand-over)", () => {
    const waiting = flowAt("daemon", {
      daemon: {
        phase: "connecting",
        kind: "local",
        attemptId: null,
        run: 1,
        outcome: { status: "waiting", text: "Connecting" },
      },
    });
    expect(scienceEligible(input({ flow: waiting }))).toBe(false);
    expect(scienceEligible(input({ flow: flowAt("daemon", { daemon: { phase: "cards" } }) }))).toBe(
      false,
    );
    expect(scienceEligible(input({ flow: flowAt("summary", { exit: "handover" }) }))).toBe(false);
  });
});

describe("scienceEligibilityToSend", () => {
  it("sends the answer when it differs from the flow's, on the daemon and provider steps", () => {
    expect(scienceEligibilityToSend(input())).toBe(true);
    expect(scienceEligibilityToSend(input({ flow: flowAt("daemon") }))).toBe(true);
    const held = flowAt("provider", { science: { eligible: true, outcome: null } });
    expect(scienceEligibilityToSend(input({ flow: held, extensionUi: false }))).toBe(false);
  });

  it("sends nothing when the flow already holds the answer", () => {
    const held = flowAt("provider", { science: { eligible: true, outcome: null } });
    expect(scienceEligibilityToSend(input({ flow: held }))).toBeNull();
    expect(
      scienceEligibilityToSend(input({ flow: flowAt("provider", { persona: "coding" }) })),
    ).toBe(null);
  });

  it("sends nothing once the provider step is behind: a dropped connection does not end the step (S9)", () => {
    const inStep = flowAt("science", { science: { eligible: true, outcome: null } });
    expect(scienceEligibilityToSend(input({ flow: inStep, extensionUi: false }))).toBeNull();
    expect(scienceEligibilityToSend(input({ flow: flowAt("summary") }))).toBeNull();
  });

  it("sends nothing on the welcome and persona steps", () => {
    expect(scienceEligibilityToSend(input({ flow: flowAt("persona") }))).toBeNull();
    expect(scienceEligibilityToSend(input({ flow: flowAt("welcome-2") }))).toBeNull();
  });
});

const installedList = {
  type: "extension_packs_list_response",
  requestId: "r1",
  autoSync: true,
  selected: ["science"],
  packs: [
    {
      id: "science",
      title: "Science",
      description: "",
      packages: [{ source: "npm:pi-molagent", status: "installed" }],
    },
  ],
} as unknown as ExtensionPacksListResponse;

const INSTALLING: PackRequestView = { pack: "science", inFlight: true, response: undefined };
const INSTALLED: PackRequestView = { pack: "science", inFlight: false, response: installedList };
const FAILED: PackRequestView = {
  pack: "science",
  inFlight: false,
  response: new Error("timed out"),
};

describe("scienceStepPlan", () => {
  it("waits with the install text while the pack installs, before any run (S3)", () => {
    expect(scienceStepPlan(INSTALLING, "idle", null)).toEqual({
      kind: "installing",
      text: "Installing science tools…",
    });
    expect(
      scienceStepPlan({ pack: null, inFlight: false, response: undefined }, "idle", null).kind,
    ).toBe("installing");
  });

  it("ends as unavailable when the install failed (S4)", () => {
    expect(scienceStepPlan(FAILED, "idle", null)).toEqual({ kind: "end", outcome: "unavailable" });
  });

  it("starts the run once the pack is installed and no run began (S5)", () => {
    expect(scienceStepPlan(INSTALLED, "idle", null)).toEqual({
      kind: "start",
      text: "Starting MolAgent…",
    });
  });

  it("shows the run while it is going, and never starts a second one", () => {
    for (const phase of ["starting", "asking", "ending"] as const satisfies SciencePhase[]) {
      expect(scienceStepPlan(INSTALLED, phase, null).kind).toBe("run");
    }
    expect(scienceStepPlan(INSTALLED, "asking", null)).toEqual({
      kind: "run",
      text: "Waiting for MolAgent…",
    });
  });

  it("a run in progress wins over a later change of the pack's request", () => {
    expect(scienceStepPlan(FAILED, "asking", null).kind).toBe("run");
    expect(scienceStepPlan(INSTALLING, "starting", null).kind).toBe("run");
  });

  it("ends with each of the runner's outcomes, and as failed when none was recorded", () => {
    for (const outcome of [
      "answered",
      "dismissed",
      "unavailable",
      "failed",
    ] as const satisfies ScienceOutcome[]) {
      expect(scienceStepPlan(INSTALLED, "ended", outcome)).toEqual({ kind: "end", outcome });
    }
    expect(scienceStepPlan(INSTALLED, "ended", null)).toEqual({ kind: "end", outcome: "failed" });
  });
});
