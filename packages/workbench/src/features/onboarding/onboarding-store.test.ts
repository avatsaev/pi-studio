import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { installHost, resetHostForTests } from "../../host/install.js";
import { type AppName, type HostOnboarding } from "../../host/types.js";
import { useUiStore } from "../../stores/ui-store.js";
import { createTestHost } from "../../test/test-host.js";
import { resetDaemonsStoreForTests, useDaemonsStore } from "../daemons/daemons-store.js";
import { type OnboardingEvent, type OnboardingRunStage } from "./onboarding-flow.js";
import { resetOnboardingStoreForTests, useOnboardingStore } from "./onboarding-store.js";

function hostOnboarding(
  stage: OnboardingRunStage,
  finish: () => Promise<void> = async () => {},
): HostOnboarding & {
  finish: Mock<() => Promise<void>>;
  setAppName: Mock<(name: AppName) => Promise<void>>;
} {
  return {
    current: () => ({ stage, forced: false }),
    setAttempt: async () => {},
    select: async () => {},
    finish: vi.fn(finish),
    setAppName: vi.fn(async (_name: AppName) => {}),
    onTourRequest: () => () => {},
  };
}

const connectCurrent = vi.fn(async () => {});

function setUp(stage: OnboardingRunStage, finish?: () => Promise<void>) {
  const onboarding = hostOnboarding(stage, finish);
  installHost(createTestHost({ onboarding }));
  // Installing the host re-read the title from it ("Test"); the toolbar starts as the app was launched.
  useUiStore.setState({ appTitle: "Pi Studio" });
  return onboarding;
}

const dispatch = (...events: OnboardingEvent[]) => {
  for (const event of events) useOnboardingStore.getState().dispatch(event);
};

/** Welcome 1..5, then the persona step. */
function toPersona() {
  dispatch(...Array.from({ length: 4 }, (): OnboardingEvent => ({ type: "continue" })));
  dispatch({ type: "continue" });
}

/** The hand-over awaits the host's `finish`: waits until it ended the onboarding. */
const handedOver = () => vi.waitFor(() => expect(useOnboardingStore.getState().ended).toBe(true));

beforeEach(() => {
  resetHostForTests();
  resetDaemonsStoreForTests();
  resetOnboardingStoreForTests();
  connectCurrent.mockClear();
  useDaemonsStore.setState({ connectCurrent });
});

afterEach(() => {
  resetHostForTests();
});

describe("begin", () => {
  it("starts the new stage at the first screen and connects to nothing", () => {
    setUp("new");
    useOnboardingStore.getState().begin("new");
    const { flow } = useOnboardingStore.getState();
    expect(flow?.step).toBe("welcome-1");
    expect(flow?.daemon).toEqual({ phase: "cards" });
    expect(connectCurrent).not.toHaveBeenCalled();
  });

  it("connects the existing stage to the current entry once, as its connecting state expects", () => {
    setUp("existing");
    useOnboardingStore.getState().begin("existing");
    useOnboardingStore.getState().begin("existing");
    expect(connectCurrent).toHaveBeenCalledTimes(1);
    expect(useOnboardingStore.getState().flow?.daemon.phase).toBe("connecting");
  });

  it("does not restart a run that exists: a development remount keeps the step", () => {
    setUp("new");
    useOnboardingStore.getState().begin("new");
    dispatch({ type: "continue" });
    useOnboardingStore.getState().begin("new");
    expect(useOnboardingStore.getState().flow?.step).toBe("welcome-2");
  });
});

describe("dispatch", () => {
  it("does nothing before begin", () => {
    dispatch({ type: "continue" });
    expect(useOnboardingStore.getState().flow).toBeNull();
  });

  it("keeps the chosen persona in the flow", () => {
    setUp("new");
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    expect(useOnboardingStore.getState().flow?.persona).toBe("scientist");
  });

  it("keeps the research-interests outcome in the flow for the summary", () => {
    setUp("new");
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch(
      { type: "choosePersona", persona: "scientist" },
      { type: "continue" },
      { type: "chooseKind", kind: "local" },
      { type: "submitted" },
      { type: "stateChanged", outcome: { status: "connected" } },
      { type: "interestsEligibility", eligible: true },
      { type: "providersChecked", show: false },
    );
    expect(useOnboardingStore.getState().flow?.step).toBe("interests");
    dispatch({ type: "interestsEnded", outcome: { kind: "save_failed" } });
    const flow = useOnboardingStore.getState().flow;
    expect(flow?.step).toBe("summary");
    expect(flow?.interests.outcome).toEqual({ kind: "save_failed" });
  });
});

describe("finishHost", () => {
  it("calls the host's finish once however often it is called", async () => {
    const onboarding = setUp("new");
    await Promise.all([
      useOnboardingStore.getState().finishHost(),
      useOnboardingStore.getState().finishHost(),
    ]);
    await useOnboardingStore.getState().finishHost();
    expect(onboarding.finish).toHaveBeenCalledTimes(1);
  });

  it("rejects when the host has no onboarding member", async () => {
    installHost(createTestHost());
    await expect(useOnboardingStore.getState().finishHost()).rejects.toThrow("no onboarding");
  });
});

/** The new stage's way to "Start using Pi Studio": the flow at the summary, then `finish`. */
function toSummary() {
  useOnboardingStore.setState({
    flow: { ...useOnboardingStore.getState().flow!, step: "summary" },
  });
}

describe("the hand-over", () => {
  it("clears the Daemons dialog's flag when the onboarding finishes, and ends after finish()", async () => {
    const onboarding = setUp("new");
    useOnboardingStore.getState().begin("new");
    useDaemonsStore.getState().openScreen();
    toSummary();
    dispatch({ type: "finish" });
    expect(useOnboardingStore.getState().ended).toBe(false);
    await handedOver();
    expect(onboarding.finish).toHaveBeenCalledTimes(1);
    expect(useDaemonsStore.getState().open).toBe(false);
    expect(useOnboardingStore.getState().ended).toBe(true);
    expect(useOnboardingStore.getState().flow?.exit).toBe("finished");
  });

  it("opens the Daemons dialog on the D26 hand-over, with the persona still readable", async () => {
    const onboarding = setUp("existing");
    useOnboardingStore.getState().begin("existing");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    dispatch({
      type: "stateChanged",
      outcome: { status: "failed", reason: "No answer", retry: { target: "connect" } },
    });
    // The failure is known while the screens are read; the hand-over waits for the persona's Continue.
    expect(useOnboardingStore.getState().flow?.exit).toBeNull();
    dispatch({ type: "continue" });
    await handedOver();
    const { flow, ended } = useOnboardingStore.getState();
    expect(flow?.exit).toBe("handover");
    expect(ended).toBe(true);
    expect(onboarding.finish).toHaveBeenCalledTimes(1);
    expect(useDaemonsStore.getState().open).toBe(true);
  });

  it("calls finish once when the steps finished first", async () => {
    const onboarding = setUp("new");
    useOnboardingStore.getState().begin("new");
    await useOnboardingStore.getState().finishHost();
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(onboarding.finish).toHaveBeenCalledTimes(1);
    expect(useOnboardingStore.getState().ended).toBe(true);
  });

  it("hands over even when the host's finish fails", async () => {
    setUp("new", () => Promise.reject(new Error("ipc down")));
    useOnboardingStore.getState().begin("new");
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(useOnboardingStore.getState().ended).toBe(true);
  });

  it("hands over once: events after the exit change nothing", async () => {
    const onboarding = setUp("new");
    useOnboardingStore.getState().begin("new");
    toSummary();
    dispatch({ type: "finish" }, { type: "finish" });
    await handedOver();
    expect(onboarding.finish).toHaveBeenCalledTimes(1);
  });
});

describe("the app's name at the end", () => {
  it("stores molagent for the Scientist and shows MolAgent once the host resolved", async () => {
    const onboarding = setUp("new");
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(onboarding.setAppName.mock.calls).toEqual([["molagent"]]);
    expect(useUiStore.getState().appTitle).toBe("MolAgent");
  });

  it("stores pi-studio for Coding and keeps Pi Studio in the toolbar", async () => {
    const onboarding = setUp("new");
    useUiStore.setState({ appTitle: "MolAgent" });
    useOnboardingStore.getState().begin("new");
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(onboarding.setAppName.mock.calls).toEqual([["pi-studio"]]);
    expect(useUiStore.getState().appTitle).toBe("Pi Studio");
  });

  it("stores the Scientist's name on the D26 hand-over too", async () => {
    const onboarding = setUp("existing");
    useOnboardingStore.getState().begin("existing");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    dispatch({
      type: "stateChanged",
      outcome: { status: "failed", reason: "No answer", retry: { target: "connect" } },
    });
    dispatch({ type: "continue" });
    await handedOver();
    expect(onboarding.setAppName.mock.calls).toEqual([["molagent"]]);
    expect(useUiStore.getState().appTitle).toBe("MolAgent");
  });

  it("stores the name when the steps ask for it, before the exit, and not again at the exit", async () => {
    const onboarding = setUp("new");
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    await useOnboardingStore.getState().recordAppName("scientist");
    expect(onboarding.setAppName.mock.calls).toEqual([["molagent"]]);
    expect(useUiStore.getState().appTitle).toBe("Pi Studio");
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(onboarding.setAppName.mock.calls).toEqual([["molagent"]]);
    expect(useUiStore.getState().appTitle).toBe("MolAgent");
  });

  it("tries again at the exit when the first store failed", async () => {
    const onboarding = setUp("new");
    onboarding.setAppName.mockRejectedValueOnce(new Error("write_failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    await useOnboardingStore.getState().recordAppName("scientist");
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(onboarding.setAppName.mock.calls).toEqual([["molagent"], ["molagent"]]);
    expect(useUiStore.getState().appTitle).toBe("MolAgent");
    warn.mockRestore();
  });

  it("ends the onboarding and keeps the title when the host cannot store the name", async () => {
    const onboarding = setUp("new");
    onboarding.setAppName.mockRejectedValue(new Error("write_failed"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    useOnboardingStore.getState().begin("new");
    toPersona();
    dispatch({ type: "choosePersona", persona: "scientist" });
    toSummary();
    dispatch({ type: "finish" });
    await handedOver();
    expect(warn).toHaveBeenCalledOnce();
    expect(useUiStore.getState().appTitle).toBe("Pi Studio");
    warn.mockRestore();
  });
});
