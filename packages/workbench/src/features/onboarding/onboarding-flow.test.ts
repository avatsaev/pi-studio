import { describe, expect, it } from "vitest";
import { type ProviderAuthInfo } from "@av-pi-studio/protocol";
import { type LocalDaemonState, type RemoteDaemonState } from "../../host/types.js";
import {
  DIAL_LIMIT_MS,
  WELCOME_STEPS,
  attemptToRemove,
  canChooseAnother,
  canGoBack,
  daemonAutoAction,
  daemonOutcome,
  initialOnboardingState,
  onboardingReducer,
  packSelectionWith,
  personaPlan,
  rejectedOutcome,
  retryAction,
  shouldShowProviderStep,
  type DaemonKind,
  type DaemonOutcome,
  type DaemonOutcomeInput,
  type InterestsOutcome,
  type OnboardingEvent,
  type OnboardingRunStage,
  type OnboardingState,
} from "./onboarding-flow.js";

function run(state: OnboardingState, ...events: OnboardingEvent[]): OnboardingState {
  return events.reduce(onboardingReducer, state);
}

const CONTINUE: OnboardingEvent = { type: "continue" };
const CONNECTED: DaemonOutcome = { status: "connected" };
const FAILED: DaemonOutcome = {
  status: "failed",
  reason: "No answer",
  retry: { target: "connect" },
};
const waitingOutcome = (text: string): DaemonOutcome => ({ status: "waiting", text });

/** Welcome 1..5 and the persona: the state at the persona step. */
function atPersona(stage: OnboardingRunStage): OnboardingState {
  return run(initialOnboardingState(stage), CONTINUE, CONTINUE, CONTINUE, CONTINUE, CONTINUE);
}

/** The new stage with a kind submitted, awaiting its connection. */
function connecting(kind: DaemonKind, attemptId?: string): OnboardingState {
  return run(
    atPersona("new"),
    CONTINUE,
    { type: "chooseKind", kind },
    { type: "submitted", attemptId },
  );
}

describe("welcome screens", () => {
  it("starts at welcome-1 with Coding preselected", () => {
    const state = initialOnboardingState("new");
    expect(state.step).toBe("welcome-1");
    expect(state.persona).toBe("coding");
    expect(state.exit).toBeNull();
  });

  it("continues through the five screens to the persona", () => {
    let state = initialOnboardingState("new");
    const seen = [state.step];
    for (let i = 0; i < 5; i += 1) {
      state = run(state, CONTINUE);
      seen.push(state.step);
    }
    expect(seen).toEqual([...WELCOME_STEPS, "persona"]);
  });

  it("goes back screen by screen, from the persona to welcome-5, and not before welcome-1", () => {
    const state = atPersona("new");
    expect(run(state, { type: "back" }).step).toBe("welcome-5");
    expect(run(state, { type: "back" }, { type: "back" }).step).toBe("welcome-4");
    const first = initialOnboardingState("new");
    expect(run(first, { type: "back" })).toBe(first);
    expect(canGoBack(first)).toBe(false);
    expect(canGoBack(run(first, CONTINUE))).toBe(true);
  });

  it("skips the intro from any welcome screen to the persona", () => {
    const third = run(initialOnboardingState("new"), CONTINUE, CONTINUE);
    expect(run(third, { type: "skipIntro" }).step).toBe("persona");
    expect(run(initialOnboardingState("existing"), { type: "skipIntro" }).step).toBe("persona");
  });

  it("ignores Skip intro after the welcome screens", () => {
    const state = atPersona("new");
    expect(run(state, { type: "skipIntro" })).toBe(state);
  });
});

describe("persona", () => {
  it("chooses a persona only on the persona step", () => {
    expect(
      run(initialOnboardingState("new"), { type: "choosePersona", persona: "scientist" }).persona,
    ).toBe("coding");
    const state = run(atPersona("new"), { type: "choosePersona", persona: "scientist" });
    expect(state.persona).toBe("scientist");
    expect(run(state, { type: "choosePersona", persona: "coding" }).persona).toBe("coding");
  });

  it("goes to the daemon choice on the new stage", () => {
    const state = run(atPersona("new"), CONTINUE);
    expect(state.step).toBe("daemon");
    expect(state.daemon).toEqual({ phase: "cards" });
    expect(canGoBack(state)).toBe(true);
  });

  it("keeps the persona across the later steps", () => {
    const state = run(
      atPersona("new"),
      { type: "choosePersona", persona: "scientist" },
      CONTINUE,
      { type: "chooseKind", kind: "local" },
      { type: "submitted" },
      { type: "stateChanged", outcome: CONNECTED },
    );
    expect(state.persona).toBe("scientist");
    expect(state.step).toBe("provider");
  });
});

describe("daemon step, new stage", () => {
  it("chooses a kind into its form and may change it", () => {
    const cards = run(atPersona("new"), CONTINUE);
    const form = run(cards, { type: "chooseKind", kind: "ssh" });
    expect(form.daemon).toEqual({ phase: "form", kind: "ssh" });
    expect(run(form, { type: "chooseKind", kind: "direct" }).daemon).toEqual({
      phase: "form",
      kind: "direct",
    });
  });

  it("goes back from the form to the cards and from the cards to the persona", () => {
    const form = run(atPersona("new"), CONTINUE, { type: "chooseKind", kind: "relay" });
    const cards = run(form, { type: "back" });
    expect(cards.daemon).toEqual({ phase: "cards" });
    expect(run(cards, { type: "back" }).step).toBe("persona");
  });

  it("submits the form: waiting, with the attempt's entry", () => {
    const state = connecting("direct", "entry-1");
    expect(state.daemon).toEqual({
      phase: "connecting",
      kind: "direct",
      attemptId: "entry-1",
      run: 1,
      outcome: waitingOutcome("Connecting"),
    });
  });

  it("ignores a submit with no choice and Continue on the daemon step", () => {
    const cards = run(atPersona("new"), CONTINUE);
    expect(run(cards, { type: "submitted" })).toBe(cards);
    expect(run(cards, CONTINUE)).toBe(cards);
    const form = run(cards, { type: "chooseKind", kind: "local" });
    expect(run(form, CONTINUE)).toBe(form);
  });

  it("has no Back, no kind change and no second submit once submitted", () => {
    const state = connecting("local");
    expect(canGoBack(state)).toBe(false);
    expect(run(state, { type: "back" })).toBe(state);
    expect(run(state, { type: "chooseKind", kind: "ssh" })).toBe(state);
    expect(run(state, { type: "submitted", attemptId: "x" })).toBe(state);
  });

  it("follows the waiting text", () => {
    const state = run(connecting("local"), {
      type: "stateChanged",
      outcome: waitingOutcome("Downloading the daemon · 42 %"),
    });
    expect(state.daemon).toMatchObject({
      outcome: waitingOutcome("Downloading the daemon · 42 %"),
    });
    expect(state.step).toBe("daemon");
  });

  it("moves to the provider step on connected", () => {
    const state = run(connecting("ssh", "e"), { type: "stateChanged", outcome: CONNECTED });
    expect(state.step).toBe("provider");
    expect(state.providers).toBe("checking");
    expect(state.exit).toBeNull();
  });

  it("keeps a failure until Retry, and lets connected win over it", () => {
    const failedState = run(connecting("direct", "e"), { type: "stateChanged", outcome: FAILED });
    expect(failedState.daemon).toMatchObject({ outcome: FAILED });
    expect(run(failedState, { type: "stateChanged", outcome: waitingOutcome("Connecting") })).toBe(
      failedState,
    );
    const other: DaemonOutcome = { status: "failed", reason: "Other", retry: null };
    expect(run(failedState, { type: "stateChanged", outcome: other })).toBe(failedState);
    expect(run(failedState, { type: "stateChanged", outcome: CONNECTED }).step).toBe("provider");
  });

  it("ignores outcomes before a submit and after the connection", () => {
    const cards = run(atPersona("new"), CONTINUE);
    expect(run(cards, { type: "stateChanged", outcome: FAILED })).toBe(cards);
    const connected = run(connecting("local"), { type: "stateChanged", outcome: CONNECTED });
    expect(run(connected, { type: "stateChanged", outcome: FAILED })).toBe(connected);
  });
});

describe("Retry and Choose another (D21, D27)", () => {
  it("offers no Choose another while waiting", () => {
    const waitingState = connecting("direct", "e");
    expect(canChooseAnother(waitingState)).toBe(false);
    expect(attemptToRemove(waitingState)).toBeNull();
    expect(run(waitingState, { type: "chooseAnother" })).toBe(waitingState);
  });

  it("offers no Choose another on the cards, the form or the provider step", () => {
    const cards = run(atPersona("new"), CONTINUE);
    expect(canChooseAnother(cards)).toBe(false);
    expect(canChooseAnother(run(cards, { type: "chooseKind", kind: "ssh" }))).toBe(false);
    const atProviderStep = run(connecting("local"), { type: "stateChanged", outcome: CONNECTED });
    expect(canChooseAnother(atProviderStep)).toBe(false);
  });

  it("offers Choose another on a failure, naming the entry to remove, and returns to the cards", () => {
    const state = run(connecting("relay", "entry-9"), { type: "stateChanged", outcome: FAILED });
    expect(canChooseAnother(state)).toBe(true);
    expect(attemptToRemove(state)).toBe("entry-9");
    const next = run(state, { type: "chooseAnother" });
    expect(next.step).toBe("daemon");
    expect(next.daemon).toEqual({ phase: "cards" });
    expect(canGoBack(next)).toBe(true);
  });

  it("names no entry to remove for This machine", () => {
    const state = run(connecting("local"), { type: "stateChanged", outcome: FAILED });
    expect(canChooseAnother(state)).toBe(true);
    expect(attemptToRemove(state)).toBeNull();
  });

  it("offers Choose another alone when a failure has nothing to retry", () => {
    const state = run(connecting("ssh", "e"), {
      type: "stateChanged",
      outcome: { status: "failed", reason: "Unsupported", retry: null },
    });
    expect(canChooseAnother(state)).toBe(true);
    expect(retryAction(state)).toBeNull();
    expect(run(state, { type: "retry" })).toBe(state);
  });

  it("retries: back to waiting with a new run, running the failed outcome's action", () => {
    const failedState = run(connecting("ssh", "e"), {
      type: "stateChanged",
      outcome: {
        status: "failed",
        reason: "Sending the daemon to the host failed",
        retry: { target: "remote", call: "install" },
      },
    });
    expect(retryAction(failedState)).toEqual({ target: "remote", call: "install" });
    const retried = run(failedState, { type: "retry" });
    expect(retried.daemon).toMatchObject({ phase: "connecting", run: 2 });
    expect(retried.daemon).toMatchObject({ outcome: { status: "waiting" } });
    expect(retryAction(retried)).toBeNull();
    expect(run(retried, { type: "retry" })).toBe(retried);
    // The retried run can fail again.
    expect(run(retried, { type: "stateChanged", outcome: FAILED }).daemon).toMatchObject({
      outcome: FAILED,
    });
  });

  it("ignores Retry when nothing failed", () => {
    const state = connecting("direct");
    expect(run(state, { type: "retry" })).toBe(state);
  });
});

describe("existing stage (D20, D26)", () => {
  it("connects to the current entry from the start, with no daemon choice", () => {
    expect(initialOnboardingState("existing").daemon).toMatchObject({
      phase: "connecting",
      kind: null,
      attemptId: null,
      run: 1,
    });
  });

  it("skips the daemon choice: a connected daemon goes from the persona to the provider step", () => {
    const state = run(
      atPersona("existing"),
      { type: "stateChanged", outcome: CONNECTED },
      CONTINUE,
    );
    expect(state.step).toBe("provider");
    expect(state.providers).toBe("checking");
  });

  it("holds a connection that opened during the welcome screens until the persona is continued", () => {
    const early = run(initialOnboardingState("existing"), {
      type: "stateChanged",
      outcome: CONNECTED,
    });
    expect(early.step).toBe("welcome-1");
    const state = run(early, CONTINUE, CONTINUE, CONTINUE, CONTINUE, CONTINUE);
    expect(state.step).toBe("persona");
    expect(run(state, CONTINUE).step).toBe("provider");
  });

  it("waits on the daemon step while still connecting, then moves on", () => {
    const waitingState = run(atPersona("existing"), CONTINUE);
    expect(waitingState.step).toBe("daemon");
    expect(waitingState.exit).toBeNull();
    expect(canGoBack(waitingState)).toBe(false);
    expect(canChooseAnother(waitingState)).toBe(false);
    expect(run(waitingState, { type: "stateChanged", outcome: CONNECTED }).step).toBe("provider");
  });

  it("hands over (D26) when the daemon fails while waiting", () => {
    const state = run(atPersona("existing"), CONTINUE, { type: "stateChanged", outcome: FAILED });
    expect(state.exit).toBe("handover");
    expect(state.step).toBe("daemon");
  });

  it("hands over when the daemon failed before the persona was continued", () => {
    const failedState = run(atPersona("existing"), { type: "stateChanged", outcome: FAILED });
    expect(failedState.exit).toBeNull();
    expect(run(failedState, CONTINUE).exit).toBe("handover");
  });

  it("never offers Choose another, even after a failure", () => {
    const state = run(atPersona("existing"), { type: "stateChanged", outcome: FAILED });
    expect(canChooseAnother(state)).toBe(false);
    expect(run(state, { type: "chooseAnother" })).toBe(state);
  });

  it("takes no further events after a handover", () => {
    const state = run(atPersona("existing"), CONTINUE, { type: "stateChanged", outcome: FAILED });
    expect(run(state, { type: "stateChanged", outcome: CONNECTED })).toBe(state);
    expect(run(state, { type: "back" })).toBe(state);
    expect(canGoBack(state)).toBe(false);
  });
});

describe("provider and summary", () => {
  function atProvider(): OnboardingState {
    return run(connecting("local"), { type: "stateChanged", outcome: CONNECTED });
  }

  it("skips to the summary when the provider step is not shown", () => {
    const state = run(atProvider(), { type: "providersChecked", show: false });
    expect(state.step).toBe("summary");
    expect(state.providers).toBeNull();
  });

  it("shows the list, then continues (or skips) to the summary", () => {
    const shown = run(atProvider(), { type: "providersChecked", show: true });
    expect(shown.step).toBe("provider");
    expect(shown.providers).toBe("list");
    expect(canGoBack(shown)).toBe(false);
    expect(run(shown, { type: "back" })).toBe(shown);
    expect(run(shown, CONTINUE).step).toBe("summary");
  });

  it("does not continue while the list is still being checked", () => {
    const checking = atProvider();
    expect(run(checking, CONTINUE)).toBe(checking);
  });

  it("ignores a provider answer anywhere else", () => {
    const cards = run(atPersona("new"), CONTINUE);
    expect(run(cards, { type: "providersChecked", show: true })).toBe(cards);
    const shown = run(atProvider(), { type: "providersChecked", show: true });
    expect(run(shown, { type: "providersChecked", show: false })).toBe(shown);
  });

  it("finishes from the summary only", () => {
    const summary = run(atProvider(), { type: "providersChecked", show: false });
    expect(summary.exit).toBeNull();
    expect(run(summary, CONTINUE)).toBe(summary);
    expect(run(summary, { type: "finish" }).exit).toBe("finished");
    const cards = run(atPersona("new"), CONTINUE);
    expect(run(cards, { type: "finish" })).toBe(cards);
  });

  it("walks the whole new-stage path", () => {
    const state = run(
      initialOnboardingState("new"),
      { type: "skipIntro" },
      { type: "choosePersona", persona: "scientist" },
      CONTINUE,
      { type: "chooseKind", kind: "direct" },
      { type: "submitted", attemptId: "e" },
      { type: "stateChanged", outcome: waitingOutcome("Connecting") },
      { type: "stateChanged", outcome: CONNECTED },
      { type: "providersChecked", show: true },
      CONTINUE,
      { type: "finish" },
    );
    expect(state.exit).toBe("finished");
    expect(state.persona).toBe("scientist");
  });
});

describe("research-interests step (R1–R8)", () => {
  const ELIGIBLE: OnboardingEvent = { type: "interestsEligibility", eligible: true };
  const OUTCOMES: InterestsOutcome[] = [
    { kind: "saved", labels: ["Molecular dynamics"], alwaysLabels: ["Core"], setup: "Run it" },
    { kind: "saved", labels: [], alwaysLabels: ["Core"] },
    { kind: "save_failed", setup: "Run it" },
    { kind: "unavailable" },
    { kind: "skipped" },
  ];

  function atProvider(): OnboardingState {
    return run(connecting("local"), { type: "stateChanged", outcome: CONNECTED });
  }

  function atInterests(): OnboardingState {
    return run(atProvider(), ELIGIBLE, { type: "providersChecked", show: false });
  }

  it("starts not eligible, with no outcome", () => {
    expect(initialOnboardingState("new").interests).toEqual({ eligible: false, outcome: null });
  });

  it("enters after the provider step is skipped, when eligible", () => {
    const state = atInterests();
    expect(state.step).toBe("interests");
    expect(state.providers).toBeNull();
  });

  it("enters after the provider list is continued, when eligible", () => {
    const shown = run(atProvider(), ELIGIBLE, { type: "providersChecked", show: true });
    expect(shown.step).toBe("provider");
    expect(run(shown, CONTINUE).step).toBe("interests");
  });

  it("goes straight to the summary when not eligible", () => {
    const skipped = run(atProvider(), { type: "providersChecked", show: false });
    expect(skipped.step).toBe("summary");
    expect(skipped.interests.outcome).toBeNull();
    const shown = run(atProvider(), { type: "providersChecked", show: true }, CONTINUE);
    expect(shown.step).toBe("summary");
    const withdrawn = run(
      atProvider(),
      ELIGIBLE,
      { type: "interestsEligibility", eligible: false },
      { type: "providersChecked", show: false },
    );
    expect(withdrawn.step).toBe("summary");
  });

  it("ignores Continue, Back, Skip intro and Finish, and offers no Back", () => {
    const state = atInterests();
    for (const event of [CONTINUE, { type: "back" }, { type: "skipIntro" }, { type: "finish" }]) {
      expect(run(state, event as OnboardingEvent)).toBe(state);
    }
    expect(canGoBack(state)).toBe(false);
  });

  it("ignores the daemon and provider events while it runs", () => {
    const state = atInterests();
    expect(run(state, { type: "providersChecked", show: true })).toBe(state);
    expect(run(state, { type: "chooseAnother" })).toBe(state);
    expect(run(state, { type: "retry" })).toBe(state);
  });

  it("leaves only on its outcome, which the summary then carries", () => {
    for (const outcome of OUTCOMES) {
      const state = run(atInterests(), { type: "interestsEnded", outcome });
      expect(state.step).toBe("summary");
      expect(state.interests).toEqual({ eligible: true, outcome });
      expect(run(state, { type: "finish" }).exit).toBe("finished");
    }
  });

  it("ignores an outcome outside the step", () => {
    const outcome: InterestsOutcome = { kind: "skipped" };
    const checking = atProvider();
    expect(run(checking, { type: "interestsEnded", outcome })).toBe(checking);
    const summary = run(atInterests(), {
      type: "interestsEnded",
      outcome: { kind: "unavailable" },
    });
    expect(run(summary, { type: "interestsEnded", outcome })).toBe(summary);
  });

  it("takes no eligibility after a handover", () => {
    const state = run(atPersona("existing"), CONTINUE, { type: "stateChanged", outcome: FAILED });
    expect(run(state, ELIGIBLE)).toBe(state);
  });
});

// ---------------------------------------------------------------------------------------------

function input(overrides: Partial<DaemonOutcomeInput> = {}): DaemonOutcomeInput {
  return {
    kind: "local",
    mode: "chosen",
    local: { state: "checking" },
    remote: { state: "unknown" },
    autoStartLocal: true,
    connection: "idle",
    handshake: false,
    transportError: null,
    dialElapsedMs: null,
    ...overrides,
  };
}

const local = (state: LocalDaemonState): Partial<DaemonOutcomeInput> => ({
  kind: "local",
  local: state,
});
const remote = (state: RemoteDaemonState): Partial<DaemonOutcomeInput> => ({
  kind: "ssh",
  remote: state,
});

describe("daemonOutcome: connected", () => {
  it.each(["local", "ssh", "direct", "relay"] as const)(
    "is connected for %s on open with server_info",
    (kind) => {
      expect(
        daemonOutcome(input({ kind, connection: "open", handshake: true, dialElapsedMs: 99_000 })),
      ).toEqual({ status: "connected" });
    },
  );

  it("waits on an open connection without server_info", () => {
    expect(
      daemonOutcome(input({ kind: "direct", connection: "open", handshake: false })).status,
    ).toBe("waiting");
  });
});

describe("daemonOutcome: this machine", () => {
  it("shows the Daemons screen's texts while the daemon is put in place", () => {
    expect(daemonOutcome(input(local({ state: "checking" })))).toEqual(waitingOutcome("Checking…"));
    expect(daemonOutcome(input(local({ state: "downloading", received: 21, total: 50 })))).toEqual(
      waitingOutcome("Downloading the daemon · 42 %"),
    );
    expect(daemonOutcome(input(local({ state: "installing" })))).toEqual(
      waitingOutcome("Installing the daemon"),
    );
    expect(daemonOutcome(input(local({ state: "starting" })))).toEqual(waitingOutcome("Starting…"));
  });

  it("waits on Connecting once the daemon runs", () => {
    expect(
      daemonOutcome(input(local({ state: "running", host: "127.0.0.1", port: 6767 }))),
    ).toEqual(waitingOutcome("Connecting"));
  });

  it.each([
    ["download_failed", "The download failed"],
    ["checksum_mismatch", "The file did not match its checksum and was deleted"],
    ["install_failed", "Installing the daemon failed"],
    ["timeout", "Did not start in time"],
    ["spawn_failed", "The daemon could not be run"],
  ] as const)("fails at once on %s, Retry starting it again", (reason, label) => {
    expect(daemonOutcome(input(local({ state: "failed", reason })))).toEqual({
      status: "failed",
      reason: label,
      retry: { target: "local", call: "start" },
    });
  });

  it("carries the output of a failed install", () => {
    const outcome = daemonOutcome(
      input(local({ state: "failed", reason: "install_failed", output: "unpack failed" })),
    );
    expect(outcome).toMatchObject({ status: "failed", detail: "unpack failed" });
  });

  it("fails an outdated daemon with Update as Retry, and an unsupported system with none", () => {
    expect(daemonOutcome(input(local({ state: "outdated", version: "0.0.1" })))).toMatchObject({
      status: "failed",
      retry: { target: "local", call: "update" },
    });
    expect(daemonOutcome(input(local({ state: "unsupported" })))).toMatchObject({
      status: "failed",
      retry: null,
    });
  });

  it("waits while a stopped daemon is started, by the setting or by the onboarding", () => {
    expect(daemonOutcome(input({ ...local({ state: "stopped" }), autoStartLocal: true }))).toEqual(
      waitingOutcome("Starting the daemon"),
    );
    expect(daemonOutcome(input({ ...local({ state: "stopped" }), autoStartLocal: false }))).toEqual(
      waitingOutcome("Starting the daemon"),
    );
  });

  it("fails a coded transport error once the daemon runs", () => {
    const outcome = daemonOutcome(
      input({
        ...local({ state: "running", host: "127.0.0.1", port: 6767 }),
        transportError: { code: "auth_failed", message: "The daemon refused the password." },
      }),
    );
    expect(outcome).toEqual({
      status: "failed",
      reason: "The daemon refused the password.",
      retry: { target: "connect" },
    });
  });

  it("has no time limit of its own before the daemon runs: it follows the host's states", () => {
    expect(
      daemonOutcome(
        input({
          ...local({ state: "downloading", received: 1, total: 9 }),
          dialElapsedMs: 600_000,
        }),
      ).status,
    ).toBe("waiting");
  });

  it("fails once the daemon runs for DIAL_LIMIT_MS without open, Retry connecting", () => {
    const running = local({ state: "running", host: "127.0.0.1", port: 6767 });
    expect(daemonOutcome(input({ ...running, dialElapsedMs: DIAL_LIMIT_MS - 1 })).status).toBe(
      "waiting",
    );
    expect(daemonOutcome(input({ ...running, dialElapsedMs: DIAL_LIMIT_MS }))).toEqual({
      status: "failed",
      reason: "The daemon is running but did not answer in time.",
      retry: { target: "connect" },
    });
  });

  it("prefers a coded transport error to the limit, and open to both", () => {
    const running = local({ state: "running", host: "127.0.0.1", port: 6767 });
    expect(
      daemonOutcome(
        input({
          ...running,
          dialElapsedMs: DIAL_LIMIT_MS,
          transportError: { code: "auth_failed", message: "refused" },
        }),
      ),
    ).toMatchObject({ reason: "refused" });
    expect(
      daemonOutcome(
        input({ ...running, connection: "open", handshake: true, dialElapsedMs: DIAL_LIMIT_MS }),
      ),
    ).toEqual({ status: "connected" });
  });
});

describe("daemonOutcome: SSH host", () => {
  it("waits with the Daemons screen's texts", () => {
    expect(daemonOutcome(input(remote({ state: "unknown" })))).toEqual(
      waitingOutcome("Checking the host…"),
    );
    expect(daemonOutcome(input(remote({ state: "checking" })))).toEqual(
      waitingOutcome("Checking the host…"),
    );
    expect(
      daemonOutcome(input(remote({ state: "installing", stage: "sending", done: 1, total: 4 }))),
    ).toEqual(waitingOutcome("Sending the daemon to the host · 25 %"));
    expect(daemonOutcome(input(remote({ state: "starting" })))).toEqual(
      waitingOutcome("Starting…"),
    );
    expect(daemonOutcome(input(remote({ state: "running" })))).toEqual(
      waitingOutcome("Connecting"),
    );
  });

  it("waits while it installs, updates or starts what the choice agreed to (P4)", () => {
    expect(daemonOutcome(input(remote({ state: "not_installed" })))).toEqual(
      waitingOutcome("Installing the daemon on the host"),
    );
    expect(daemonOutcome(input(remote({ state: "outdated", version: "0.0.1" })))).toEqual(
      waitingOutcome("Updating the daemon on the host"),
    );
    expect(daemonOutcome(input(remote({ state: "stopped" })))).toEqual(
      waitingOutcome("Starting the daemon"),
    );
  });

  it("fails a failed install with Retry running the install again, and a failed start with start", () => {
    expect(
      daemonOutcome(input(remote({ state: "failed", reason: "send_failed", output: "no space" }))),
    ).toEqual({
      status: "failed",
      reason: "Sending the daemon to the host failed",
      detail: "no space",
      retry: { target: "remote", call: "install" },
    });
    expect(daemonOutcome(input(remote({ state: "failed", reason: "not_healthy" })))).toMatchObject({
      status: "failed",
      retry: { target: "remote", call: "start" },
    });
  });

  it("waits with Stopping… while the daemon is being stopped, and fails a foreign daemon or a stop that did not stop with Retry looking again", () => {
    expect(daemonOutcome(input(remote({ state: "stopping" })))).toEqual(
      waitingOutcome("Stopping…"),
    );
    expect(daemonOutcome(input(remote({ state: "failed", reason: "foreign_daemon" })))).toEqual({
      status: "failed",
      reason: "This daemon was not started by the app",
      retry: { target: "remote", call: "refresh" },
    });
    expect(daemonOutcome(input(remote({ state: "failed", reason: "stop_failed" })))).toEqual({
      status: "failed",
      reason: "The daemon is still running",
      retry: { target: "remote", call: "refresh" },
    });
  });

  it("fails an unsupported host naming its system, with only Choose another", () => {
    expect(
      daemonOutcome(input(remote({ state: "unsupported", system: "Linux x86_64 (musl)" }))),
    ).toEqual({
      status: "failed",
      reason: "This system is not supported (Linux x86_64 (musl))",
      retry: null,
    });
  });

  it("fails a coded transport error once the daemon runs", () => {
    expect(
      daemonOutcome(
        input({
          ...remote({ state: "running" }),
          transportError: { code: "certificate_rejected", message: "certificate rejected" },
        }),
      ),
    ).toMatchObject({
      status: "failed",
      reason: "certificate rejected",
      retry: { target: "connect" },
    });
  });

  it("fails once the host's daemon runs for DIAL_LIMIT_MS without open, Retry connecting", () => {
    const running = remote({ state: "running" });
    expect(daemonOutcome(input({ ...running, dialElapsedMs: 0 }))).toEqual(
      waitingOutcome("Connecting"),
    );
    expect(daemonOutcome(input({ ...running, dialElapsedMs: DIAL_LIMIT_MS - 1 })).status).toBe(
      "waiting",
    );
    expect(daemonOutcome(input({ ...running, dialElapsedMs: DIAL_LIMIT_MS }))).toEqual({
      status: "failed",
      reason: "The daemon is running but did not answer in time.",
      retry: { target: "connect" },
    });
  });

  it("runs no clock before the daemon runs, and an open connection wins over the limit", () => {
    expect(
      daemonOutcome(input({ ...remote({ state: "checking" }), dialElapsedMs: 600_000 })).status,
    ).toBe("waiting");
    expect(
      daemonOutcome(
        input({
          ...remote({ state: "running" }),
          connection: "open",
          handshake: true,
          dialElapsedMs: DIAL_LIMIT_MS,
        }),
      ),
    ).toEqual({ status: "connected" });
  });
});

describe("daemonOutcome: address and pairing link (O11)", () => {
  it.each(["direct", "relay"] as const)(
    "waits for %s before the first dial and within 15 s",
    (kind) => {
      expect(daemonOutcome(input({ kind, dialElapsedMs: null }))).toEqual(
        waitingOutcome("Connecting"),
      );
      expect(daemonOutcome(input({ kind, connection: "connecting", dialElapsedMs: 0 }))).toEqual(
        waitingOutcome("Connecting"),
      );
      expect(daemonOutcome(input({ kind, dialElapsedMs: DIAL_LIMIT_MS - 1 }))).toEqual(
        waitingOutcome("Connecting"),
      );
    },
  );

  it("fails an address at the 15 s limit, Retry connecting again", () => {
    expect(daemonOutcome(input({ kind: "direct", dialElapsedMs: DIAL_LIMIT_MS }))).toEqual({
      status: "failed",
      reason: "The daemon did not answer in time. Check the address and that it is running.",
      retry: { target: "connect" },
    });
  });

  it("fails a pairing link at the 15 s limit with the relay's words", () => {
    expect(daemonOutcome(input({ kind: "relay", dialElapsedMs: 40_000 }))).toEqual({
      status: "failed",
      reason: "The daemon did not answer through the relay in time.",
      retry: { target: "connect" },
    });
  });

  it("fails a wrong password at once, with no limit needed", () => {
    expect(
      daemonOutcome(
        input({
          kind: "direct",
          dialElapsedMs: 120,
          transportError: {
            code: "auth_failed",
            message: "The daemon refused the password (401).",
          },
        }),
      ),
    ).toEqual({
      status: "failed",
      reason: "The daemon refused the password (401).",
      retry: { target: "connect" },
    });
  });

  it("fails a refused pairing link at once", () => {
    expect(
      daemonOutcome(
        input({
          kind: "relay",
          dialElapsedMs: 300,
          transportError: {
            code: "wrong_key",
            message: "The pairing link does not match this daemon.",
          },
        }),
      ),
    ).toMatchObject({ status: "failed", reason: "The pairing link does not match this daemon." });
  });

  it("ignores the local and remote states", () => {
    expect(
      daemonOutcome(
        input({
          kind: "direct",
          local: { state: "failed", reason: "timeout" },
          remote: { state: "failed", reason: "timeout" },
        }),
      ),
    ).toEqual(waitingOutcome("Connecting"));
  });
});

describe("daemonOutcome: an existing entry (D26)", () => {
  const existing = { mode: "existing" } as const;

  it("fails a stopped local daemon only when nothing starts it", () => {
    expect(
      daemonOutcome(input({ ...existing, ...local({ state: "stopped" }), autoStartLocal: true }))
        .status,
    ).toBe("waiting");
    expect(
      daemonOutcome(input({ ...existing, ...local({ state: "stopped" }), autoStartLocal: false })),
    ).toEqual({ status: "failed", reason: "Stopped", retry: null });
  });

  it.each([
    { state: "not_installed" },
    { state: "stopped" },
    { state: "outdated", version: "0.0.1" },
  ] as const)(
    "fails an SSH daemon that is $state: nothing is installed or started unasked",
    (state) => {
      expect(daemonOutcome(input({ ...existing, ...remote(state) })).status).toBe("failed");
    },
  );
});

describe("rejectedOutcome", () => {
  it("shows a rejected call's message and detail", () => {
    expect(rejectedOutcome("invalid_link", { target: "connect" })).toEqual({
      status: "failed",
      reason: "This is not a valid pairing link.",
      retry: { target: "connect" },
    });
    expect(rejectedOutcome("secret_missing", null)).toMatchObject({
      status: "failed",
      detail: "Edit the daemon and enter it again.",
      retry: null,
    });
  });
});

describe("daemonAutoAction (P4)", () => {
  const act = (overrides: Partial<DaemonOutcomeInput>) => daemonAutoAction(input(overrides));

  it("installs on an SSH host without a daemon", () => {
    expect(act(remote({ state: "not_installed" }))).toEqual({ target: "remote", call: "install" });
  });

  it("updates an outdated SSH daemon", () => {
    expect(act(remote({ state: "outdated", version: "0.0.1" }))).toEqual({
      target: "remote",
      call: "update",
    });
  });

  it("starts a stopped SSH daemon", () => {
    expect(act(remote({ state: "stopped" }))).toEqual({ target: "remote", call: "start" });
  });

  it("connects to a running SSH daemon with an idle connection, and only then", () => {
    expect(act({ ...remote({ state: "running" }), connection: "idle" })).toEqual({
      target: "connect",
    });
    expect(act({ ...remote({ state: "running" }), connection: "connecting" })).toBeNull();
    expect(act({ ...remote({ state: "running" }), connection: "open" })).toBeNull();
  });

  it.each([
    { state: "checking" },
    { state: "starting" },
    { state: "installing", stage: "sending" },
    { state: "failed", reason: "install_failed" },
    { state: "unsupported", system: "FreeBSD" },
  ] as const)("does nothing in the SSH state $state", (state) => {
    expect(act(remote(state))).toBeNull();
  });

  it("looks once at an SSH host that has not been looked at, chosen here or not", () => {
    expect(act(remote({ state: "unknown" }))).toEqual({ target: "remote", call: "refresh" });
    expect(act({ ...remote({ state: "unknown" }), mode: "existing" })).toEqual({
      target: "remote",
      call: "refresh",
    });
  });

  it("does nothing after a coded transport failure, which would loop on an idle connection", () => {
    expect(
      act({
        ...remote({ state: "running" }),
        transportError: { code: "auth_failed", message: "refused" },
      }),
    ).toBeNull();
  });

  it("installs, updates and starts nothing for an entry that was not chosen here", () => {
    for (const state of [
      { state: "not_installed" },
      { state: "outdated", version: "0.0.1" },
      { state: "stopped" },
    ] as const) {
      expect(act({ ...remote(state), mode: "existing" })).toBeNull();
    }
    expect(act({ ...remote({ state: "running" }), mode: "existing" })).toEqual({
      target: "connect",
    });
  });

  it("starts a stopped local daemon only when the setting that would is off", () => {
    expect(act({ ...local({ state: "stopped" }), autoStartLocal: false })).toEqual({
      target: "local",
      call: "start",
    });
    expect(act({ ...local({ state: "stopped" }), autoStartLocal: true })).toBeNull();
    expect(
      act({ ...local({ state: "stopped" }), autoStartLocal: false, mode: "existing" }),
    ).toBeNull();
  });

  it("connects to a running local daemon with an idle connection", () => {
    expect(act(local({ state: "running", host: "127.0.0.1", port: 6767 }))).toEqual({
      target: "connect",
    });
  });

  it("does nothing for an address or a pairing link", () => {
    expect(act({ kind: "direct", remote: { state: "not_installed" } })).toBeNull();
    expect(act({ kind: "relay", local: { state: "running", host: "h", port: 1 } })).toBeNull();
  });
});

function provider(configured: ProviderAuthInfo["configured"]): ProviderAuthInfo {
  return { id: "p", name: "P", authTypes: ["oauth"], configured };
}

describe("shouldShowProviderStep (P5)", () => {
  it("shows when every provider is confirmed unconfigured", () => {
    expect(shouldShowProviderStep(true, [provider(false), provider(false)])).toBe(true);
  });

  it("skips when any provider is configured", () => {
    expect(shouldShowProviderStep(true, [provider(false), provider(true)])).toBe(false);
    expect(shouldShowProviderStep(true, [provider(true)])).toBe(false);
  });

  it('skips on "unknown": an unconfirmed probe is no evidence of a missing credential', () => {
    expect(shouldShowProviderStep(true, [provider("unknown")])).toBe(false);
    expect(shouldShowProviderStep(true, [provider(false), provider("unknown")])).toBe(false);
  });

  it("skips without the capability, however the list looks", () => {
    expect(shouldShowProviderStep(false, [provider(false)])).toBe(false);
  });

  it("skips while the list has not loaded and when it is empty", () => {
    expect(shouldShowProviderStep(true, undefined)).toBe(false);
    expect(shouldShowProviderStep(true, [])).toBe(false);
  });
});

describe("persona plan (D10, D11, P7)", () => {
  it("Coding changes nothing", () => {
    expect(personaPlan("coding")).toEqual({ viewersOn: [], packsAdded: [], packLabel: null });
  });

  it("Scientist turns the molecule viewer on and adds the science pack", () => {
    expect(personaPlan("scientist")).toEqual({
      viewersOn: ["molviewer"],
      packsAdded: ["science"],
      packLabel: "MolAgent science tools",
    });
  });

  it("adds a pack to the selection once, additions only", () => {
    expect(packSelectionWith(["a", "b"], ["science"])).toEqual(["a", "b", "science"]);
    expect(packSelectionWith([], ["science"])).toEqual(["science"]);
  });

  it("sends nothing when the pack is already selected or nothing is added", () => {
    expect(packSelectionWith(["science", "a"], ["science"])).toBeNull();
    expect(packSelectionWith(["a"], [])).toBeNull();
  });
});
