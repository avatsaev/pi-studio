import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { installHost, resetHostForTests } from "../../host/install.js";
import { type DaemonEntryView, type HostOnboarding } from "../../host/types.js";
import { createTestDaemons, type TestDaemons } from "../../test/test-daemons.js";
import { createTestHost } from "../../test/test-host.js";
import { resetDaemonsStoreForTests, useDaemonsStore } from "../daemons/daemons-store.js";
import { type DaemonKind, type OnboardingEvent } from "./onboarding-flow.js";
import { resetOnboardingStoreForTests, useOnboardingStore } from "./onboarding-store.js";
import {
  chooseAnotherDaemon,
  retryDaemon,
  runDaemonAction,
  submitAttempt,
  submitLocal,
} from "./use-daemon-step.js";

type Calls = Mock<(...args: never[]) => Promise<void>>;

interface Setup {
  daemons: TestDaemons;
  onboarding: HostOnboarding & { setAttempt: Calls; select: Calls };
  connectCurrent: Mock<() => Promise<void>>;
}

function setUp(select: (id: string) => Promise<void> = async () => {}): Setup {
  const daemons = createTestDaemons({ currentId: null });
  const onboarding = {
    current: () => ({ stage: "new" as const, forced: false, localDownloadBytes: 50_000_000 }),
    setAttempt: vi.fn(async (_id: string | null) => {}),
    select: vi.fn(select),
    finish: vi.fn(async () => {}),
    onTourRequest: () => () => {},
  } as unknown as Setup["onboarding"];
  installHost(createTestHost({ daemons, onboarding }));
  const connectCurrent = vi.fn(async () => {});
  useDaemonsStore.setState({ connectCurrent });
  return { daemons, onboarding, connectCurrent };
}

const dispatch = (...events: OnboardingEvent[]) => {
  for (const event of events) useOnboardingStore.getState().dispatch(event);
};

/** The new stage at the daemon step with `kind` chosen. */
function atForm(kind: DaemonKind) {
  useOnboardingStore.getState().begin("new");
  dispatch(...Array.from({ length: 6 }, (): OnboardingEvent => ({ type: "continue" })), {
    type: "chooseKind",
    kind,
  });
}

const flow = () => useOnboardingStore.getState().flow;

beforeEach(() => {
  resetHostForTests();
  resetDaemonsStoreForTests();
  resetOnboardingStoreForTests();
});

afterEach(() => {
  resetHostForTests();
});

describe("submitLocal", () => {
  it("makes local current, then starts the daemon itself (the launch probe is skipped on the new stage)", async () => {
    const { daemons, onboarding } = setUp();
    const start = vi.spyOn(daemons.local, "start");
    atForm("local");

    await submitLocal();

    expect(onboarding.select).toHaveBeenCalledWith("local");
    expect(start).toHaveBeenCalledTimes(1);
    expect(flow()?.daemon).toMatchObject({ phase: "connecting", kind: "local", attemptId: null });
  });

  it("fails the step with only Choose another when the entry cannot be made current", async () => {
    const { daemons } = setUp(async () => {
      throw new Error("busy");
    });
    const start = vi.spyOn(daemons.local, "start");
    atForm("local");

    await submitLocal();

    expect(start).not.toHaveBeenCalled();
    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      kind: "local",
      outcome: { status: "failed", retry: null },
    });
  });

  it("shows a refused start with Retry starting again", async () => {
    const { daemons } = setUp();
    vi.spyOn(daemons.local, "start").mockRejectedValue(
      Object.assign(new Error("unsupported"), { code: "unsupported" }),
    );
    atForm("local");

    await submitLocal();

    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      outcome: {
        status: "failed",
        reason: "A local daemon is not available here.",
        retry: { target: "local", call: "start" },
      },
    });
  });
});

describe("submitAttempt", () => {
  async function added(kind: "direct" | "ssh"): Promise<DaemonEntryView> {
    const { daemons } = setUpResult;
    return kind === "direct"
      ? daemons.add({ kind: "direct", name: "Box", address: "ws://10.0.0.9:6767" })
      : daemons.add({ kind: "ssh", name: "Host", host: "example.org" });
  }
  let setUpResult: Setup;

  beforeEach(() => {
    setUpResult = setUp();
  });

  it("records the entry as the attempt, makes it current, then dials an address", async () => {
    atForm("direct");
    const entry = await added("direct");

    await submitAttempt("direct", entry);

    const { onboarding, connectCurrent } = setUpResult;
    expect(onboarding.setAttempt).toHaveBeenCalledWith(entry.id);
    expect(onboarding.select).toHaveBeenCalledWith(entry.id);
    expect(onboarding.setAttempt.mock.invocationCallOrder[0]).toBeLessThan(
      onboarding.select.mock.invocationCallOrder[0] ?? 0,
    );
    expect(connectCurrent).toHaveBeenCalledTimes(1);
    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      kind: "direct",
      attemptId: entry.id,
    });
  });

  it("dials nothing for an SSH host: the follower looks at it, installs and connects", async () => {
    atForm("ssh");
    const entry = await added("ssh");

    await submitAttempt("ssh", entry);

    expect(setUpResult.connectCurrent).not.toHaveBeenCalled();
    expect(flow()?.daemon).toMatchObject({ phase: "connecting", kind: "ssh", attemptId: entry.id });
  });

  it("keeps the added entry as the attempt when it could not be made current, so Choose another removes it", async () => {
    setUpResult.onboarding.select.mockRejectedValueOnce(new Error("busy"));
    atForm("direct");
    const entry = await added("direct");

    await submitAttempt("direct", entry);

    expect(setUpResult.connectCurrent).not.toHaveBeenCalled();
    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      attemptId: entry.id,
      outcome: { status: "failed", retry: null },
    });
  });

  it("fails when the form reported no entry", async () => {
    atForm("direct");
    await submitAttempt("direct", undefined);
    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      attemptId: null,
      outcome: { status: "failed" },
    });
  });
});

describe("chooseAnotherDaemon (D21, O5)", () => {
  async function failedAttempt(s: Setup): Promise<DaemonEntryView> {
    atForm("direct");
    const entry = await s.daemons.add({
      kind: "direct",
      name: "Box",
      address: "ws://10.0.0.9:6767",
    });
    await submitAttempt("direct", entry);
    dispatch({
      type: "stateChanged",
      outcome: { status: "failed", reason: "No answer", retry: { target: "connect" } },
    });
    return entry;
  }

  it("removes the attempt's entry, clears the attempt and goes back to the cards", async () => {
    const s = setUp();
    const entry = await failedAttempt(s);
    const remove = vi.spyOn(s.daemons, "remove");

    await chooseAnotherDaemon();

    expect(remove).toHaveBeenCalledWith(entry.id);
    expect(s.daemons.snapshot().entries.map((e) => e.id)).not.toContain(entry.id);
    expect(s.onboarding.setAttempt).toHaveBeenLastCalledWith(null);
    expect(flow()?.daemon).toEqual({ phase: "cards" });
  });

  it("leaves the attempt recorded when the entry could not be removed: the app removes it at its next start", async () => {
    const s = setUp();
    await failedAttempt(s);
    vi.spyOn(s.daemons, "remove").mockRejectedValue(new Error("disk"));
    s.onboarding.setAttempt.mockClear();

    await chooseAnotherDaemon();

    expect(s.onboarding.setAttempt).not.toHaveBeenCalled();
    expect(flow()?.daemon).toEqual({ phase: "cards" });
  });

  it("does nothing while the connection is awaited (D27)", async () => {
    const s = setUp();
    atForm("direct");
    const entry = await s.daemons.add({
      kind: "direct",
      name: "Box",
      address: "ws://10.0.0.9:6767",
    });
    await submitAttempt("direct", entry);
    const remove = vi.spyOn(s.daemons, "remove");

    await chooseAnotherDaemon();

    expect(remove).not.toHaveBeenCalled();
    expect(flow()?.daemon.phase).toBe("connecting");
  });
});

describe("retryDaemon", () => {
  it("runs the failed outcome's action in a new run", async () => {
    const s = setUp();
    const start = vi.spyOn(s.daemons.local, "start");
    atForm("local");
    await submitLocal();
    start.mockClear();
    dispatch({
      type: "stateChanged",
      outcome: {
        status: "failed",
        reason: "The download failed",
        retry: { target: "local", call: "start" },
      },
    });

    retryDaemon();

    expect(start).toHaveBeenCalledTimes(1);
    expect(flow()?.daemon).toMatchObject({
      phase: "connecting",
      run: 2,
      outcome: { status: "waiting", text: "Trying again" },
    });
  });

  it("does nothing without a failure to retry", async () => {
    const s = setUp();
    const start = vi.spyOn(s.daemons.local, "start");
    atForm("local");
    await submitLocal();
    start.mockClear();

    retryDaemon();

    expect(start).not.toHaveBeenCalled();
    expect(flow()?.daemon).toMatchObject({ run: 1 });
  });
});

describe("runDaemonAction", () => {
  it("connects through the daemons store, whose rejections the follower reads", async () => {
    const s = setUp();
    expect(await runDaemonAction({ target: "connect" })).toBeNull();
    expect(s.connectCurrent).toHaveBeenCalledTimes(1);
  });

  it("answers the code a host call rejected with", async () => {
    const s = setUp();
    vi.spyOn(s.daemons.remote, "refresh").mockRejectedValue(
      Object.assign(new Error("busy"), { code: "busy" }),
    );
    expect(await runDaemonAction({ target: "remote", call: "refresh" })).toBe("busy");
    expect(await runDaemonAction({ target: "local", call: "refresh" })).toBeNull();
  });
});
