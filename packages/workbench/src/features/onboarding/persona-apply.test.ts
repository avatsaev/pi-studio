import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { type PiStudioClient } from "@av-pi-studio/client";
import type { ExtensionPacksListResponse, ExtensionPacksSetResponse } from "@av-pi-studio/protocol";
import { resetToastStoreForTests, useToastStore } from "@av-pi-studio/ui-library";
import { installHost, resetHostForTests } from "../../host/install.js";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { createTestDaemons } from "../../test/test-daemons.js";
import { createTestHost } from "../../test/test-host.js";
import { useUiStore } from "../../stores/ui-store.js";
import { useViewerSettingsStore } from "../../viewer-plugins/viewer-settings-store.js";
import { initialOnboardingState, type OnboardingState } from "./onboarding-flow.js";
import { SYNC_POLL_MS, usePackInstallStore } from "./pack-install-store.js";
import {
  applyPersonaWhenConnected,
  currentDaemonId,
  endPersonaRun,
  personaDue,
  resetPersonaRun,
} from "./persona-apply.js";

function list(selected: string[], over: Partial<ExtensionPacksListResponse> = {}) {
  return {
    type: "extension_packs_list_response",
    requestId: "l",
    autoSync: true,
    selected,
    packs: [{ id: "science", title: "Science", description: "", packages: [] }],
    ...over,
  } as ExtensionPacksListResponse;
}

function answer(over: Partial<ExtensionPacksSetResponse> = {}) {
  return {
    type: "extension_packs_set_response",
    requestId: "s",
    ok: true,
    autoSync: true,
    selected: ["core", "science"],
    packs: [{ id: "science", title: "Science", description: "", packages: [] }],
    ...over,
  } as ExtensionPacksSetResponse;
}

interface Fake {
  client: PiStudioClient;
  calls: string[];
  setExtensionPacks: Mock<(packs: string[]) => Promise<ExtensionPacksSetResponse>>;
  finishSet(response: ExtensionPacksSetResponse | Error): void;
}

interface FakeOptions {
  selected?: string[];
  viewerCapable?: boolean;
  /** The daemon's viewer document already has the molecule viewer on. */
  viewerOn?: boolean;
}

/** A client whose `setExtensionPacks` answers when the test says so. */
function fakeClient(options: FakeOptions = {}): Fake {
  const calls: string[] = [];
  const pending = Promise.withResolvers<ExtensionPacksSetResponse>();
  const setExtensionPacks = vi.fn((packs: string[]) => {
    calls.push(`setExtensionPacks ${packs.join(",")}`);
    return pending.promise;
  });
  const client = {
    hasViewerSettingsCapability: () => options.viewerCapable ?? true,
    getViewerSettings: async () => {
      calls.push("getViewerSettings");
      return { viewers: options.viewerOn ? { molviewer: { enabled: true } } : {} };
    },
    setViewerSettings: async (patch: Record<string, { enabled: boolean }>) => {
      calls.push(`setViewerSettings ${JSON.stringify(patch)}`);
      return { viewers: patch };
    },
    listExtensionPacks: async () => {
      calls.push("listExtensionPacks");
      return list(options.selected ?? ["core"]);
    },
    setExtensionPacks,
    syncExtensionPacks: async () => {
      calls.push("syncExtensionPacks");
      return answer();
    },
  } as unknown as PiStudioClient;
  const finishSet = (value: ExtensionPacksSetResponse | Error): void =>
    value instanceof Error ? pending.reject(value) : pending.resolve(value);
  return { client, calls, setExtensionPacks, finishSet };
}

function connect(client: PiStudioClient): void {
  useConnectionStore.setState({
    status: "open",
    client,
    serverInfo: { status: "server_info", serverId: "s", capabilities: {}, features: {} },
  });
}

function disconnect(): void {
  useConnectionStore.setState({ status: "idle", client: null, serverInfo: null });
}

function flowAt(
  step: OnboardingState["step"],
  over: Partial<OnboardingState> = {},
): OnboardingState {
  return {
    ...initialOnboardingState("new"),
    step,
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

beforeEach(() => {
  resetHostForTests();
  installHost(createTestHost({ daemons: createTestDaemons({ currentId: "local" }) }));
  resetToastStoreForTests();
  useViewerSettingsStore.getState().reset();
  useUiStore.setState({ settingsOpen: false, settingsCategory: null });
  disconnect();
  resetPersonaRun();
});

afterEach(() => {
  resetPersonaRun();
  disconnect();
  resetHostForTests();
});

describe("personaDue", () => {
  it("is the chosen persona once the daemon is connected and the persona step is behind, on the interests step too (it waits for the pack request)", () => {
    for (const step of ["daemon", "provider", "interests", "summary"] as const) {
      expect(personaDue(flowAt(step, { persona: "scientist" }))).toBe("scientist");
    }
  });

  it("is not due before the persona is chosen, even though an existing install's connection is open", () => {
    expect(personaDue(flowAt("welcome-3", { persona: "scientist" }))).toBeNull();
    expect(personaDue(flowAt("persona", { persona: "scientist" }))).toBeNull();
  });

  it("is not due without a connected outcome, nor after the exit (a D26 hand-over is not a connection)", () => {
    const waiting = flowAt("daemon", {
      daemon: {
        phase: "connecting",
        kind: "local",
        attemptId: null,
        run: 1,
        outcome: { status: "waiting", text: "Connecting" },
      },
    });
    expect(personaDue(waiting)).toBeNull();
    expect(personaDue(flowAt("daemon", { daemon: { phase: "cards" } }))).toBeNull();
    expect(personaDue(flowAt("summary", { exit: "finished" }))).toBeNull();
  });
});

describe("applyPersonaWhenConnected", () => {
  it("sends the viewer first, then the pack selection with `science` added to what the daemon has", async () => {
    const fake = fakeClient({ selected: ["core", "swe"] });
    connect(fake.client);
    applyPersonaWhenConnected("scientist", currentDaemonId());
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    expect(fake.calls).toEqual([
      "getViewerSettings",
      'setViewerSettings {"molviewer":{"enabled":true}}',
      "listExtensionPacks",
      "setExtensionPacks core,swe,science",
    ]);
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(true);
    expect(usePackInstallStore.getState().inFlight).toBe(true);
  });

  it("sends nothing for Coding", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("coding", currentDaemonId());
    await Promise.resolve();
    expect(fake.calls).toEqual([]);
  });

  it("applies once per run, however often it is asked", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalledTimes(1));
    applyPersonaWhenConnected("scientist", null);
    await Promise.resolve();
    expect(fake.setExtensionPacks).toHaveBeenCalledTimes(1);
  });

  it("waits for the connection, then applies", async () => {
    const fake = fakeClient();
    applyPersonaWhenConnected("scientist", null);
    expect(fake.calls).toEqual([]);
    connect(fake.client);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
  });

  it("changes nothing the daemon already has: the viewer on and `science` selected", async () => {
    const fake = fakeClient({ selected: ["science"], viewerOn: true });
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(usePackInstallStore.getState().response).toBeDefined());
    expect(fake.calls).toEqual(["getViewerSettings", "listExtensionPacks"]);
    expect(usePackInstallStore.getState().inFlight).toBe(false);
  });

  it("leaves the viewer alone on a daemon without the capability, and still asks for the pack", async () => {
    const fake = fakeClient({ viewerCapable: false });
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    expect(fake.calls).toEqual(["listExtensionPacks", "setExtensionPacks core,science"]);
  });

  it("keeps the viewer on when the install fails (P7), with the failure as the pack's state", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    fake.finishSet(answer({ ok: false, error: "unknown pack: science" }));
    await vi.waitFor(() => expect(usePackInstallStore.getState().inFlight).toBe(false));
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(true);
    expect(usePackInstallStore.getState().response).toMatchObject({ ok: false });
  });

  it("applies only when the connection is to the daemon the run was waiting for", async () => {
    const fake = fakeClient();
    applyPersonaWhenConnected("scientist", "someone-else");
    connect(fake.client);
    await Promise.resolve();
    expect(fake.calls).toEqual([]);
    applyPersonaWhenConnected("scientist", "someone-else");
    expect(fake.calls).toEqual([]);
  });
});

describe("the hand-over (D26 and the toast)", () => {
  it("applies a Scientist choice only if that daemon connects later in the run", async () => {
    const fake = fakeClient();
    endPersonaRun("handover", "scientist", "local");
    expect(fake.calls).toEqual([]);
    connect(fake.client);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
  });

  it("drops nothing a first connection already did: a finished run does not apply again", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    endPersonaRun("handover", "scientist", "local");
    await Promise.resolve();
    expect(fake.setExtensionPacks).toHaveBeenCalledTimes(1);
  });

  it("gives a toast with Open Settings when the install settles after the onboarding ended", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    endPersonaRun("finished", "scientist", "local");
    fake.finishSet(
      answer({
        packs: [
          {
            id: "science",
            title: "S",
            description: "",
            packages: [{ source: "npm:x", status: "installed" }],
          },
        ],
      } as Partial<ExtensionPacksSetResponse>),
    );
    await vi.waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    const [toast] = useToastStore.getState().toasts;
    expect(toast?.content).toBe("Installed the science tools.");
    expect(toast?.action?.label).toBe("Open Settings");
    toast?.action?.onSelect();
    expect(useUiStore.getState()).toMatchObject({
      settingsOpen: true,
      settingsCategory: "extensions",
    });
  });

  it("gives an error toast for a failure after the end, and none when it settled before", async () => {
    const early = fakeClient();
    connect(early.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(early.setExtensionPacks).toHaveBeenCalled());
    early.finishSet(new Error("timed out"));
    await vi.waitFor(() => expect(usePackInstallStore.getState().inFlight).toBe(false));
    endPersonaRun("finished", "scientist", "local");
    expect(useToastStore.getState().toasts).toHaveLength(0);

    resetPersonaRun();
    const late = fakeClient();
    connect(late.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(late.setExtensionPacks).toHaveBeenCalled());
    endPersonaRun("finished", "scientist", "local");
    late.finishSet(new Error("timed out"));
    await vi.waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    expect(useToastStore.getState().toasts[0]?.content).toBe(
      "Could not install the science tools: timed out",
    );
  });
});

describe("the pack store", () => {
  it("drops the answer of an earlier run", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    resetPersonaRun();
    fake.finishSet(answer());
    await Promise.resolve();
    await Promise.resolve();
    expect(usePackInstallStore.getState()).toMatchObject({
      pack: null,
      inFlight: false,
      response: undefined,
    });
  });

  it("retries with a sync, and ignores a retry while a request is in flight", async () => {
    const fake = fakeClient();
    connect(fake.client);
    applyPersonaWhenConnected("scientist", null);
    await vi.waitFor(() => expect(fake.setExtensionPacks).toHaveBeenCalled());
    await usePackInstallStore.getState().retry(fake.client);
    expect(fake.calls).not.toContain("syncExtensionPacks");
    fake.finishSet(new Error("rpc_error"));
    await vi.waitFor(() => expect(usePackInstallStore.getState().inFlight).toBe(false));
    await usePackInstallStore.getState().retry(fake.client);
    expect(fake.calls.at(-1)).toBe("syncExtensionPacks");
    expect(usePackInstallStore.getState().response).toMatchObject({ ok: true });
  });

  it("waits for a sync that is already running before it takes a list answer for the pack's state", async () => {
    vi.useFakeTimers();
    try {
      const pending = (syncInProgress: boolean, status: string) =>
        list(["core", "science"], {
          syncInProgress,
          packs: [
            {
              id: "science",
              title: "Science",
              description: "",
              packages: [{ source: "git:x", status }],
            },
          ],
        } as Partial<ExtensionPacksListResponse>);
      const answers = [
        pending(true, "pending"),
        pending(true, "pending"),
        pending(false, "installed"),
      ];
      const listExtensionPacks = vi.fn(async () => answers.shift()!);
      const client = { listExtensionPacks } as unknown as PiStudioClient;
      const done = usePackInstallStore.getState().start(client, ["science"]);
      await vi.advanceTimersByTimeAsync(SYNC_POLL_MS * 2);
      await done;
      expect(listExtensionPacks).toHaveBeenCalledTimes(3);
      expect(usePackInstallStore.getState()).toMatchObject({
        inFlight: false,
        response: { syncInProgress: false },
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
