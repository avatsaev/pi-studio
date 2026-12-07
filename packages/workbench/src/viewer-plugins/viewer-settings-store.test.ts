import { beforeEach, describe, expect, it } from "vitest";
import type { PiStudioClient, ViewerSettingsPatch } from "@av-pi-studio/client";
import type { ViewerSettings } from "@av-pi-studio/protocol";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { resetToastStoreForTests, useToastStore } from "@av-pi-studio/ui-library";
import { isViewerEnabled, useViewerSettingsStore } from "./viewer-settings-store.js";

/**
 * Minimal stub of the `PiStudioClient` surface the store touches
 * (`hasViewerSettingsCapability`/`getViewerSettings`/`setViewerSettings`/
 * `onViewerSettingsUpdate`) — no real transport, matching `agent-ui-store.test.ts`'s
 * `makeFakeClient` shape.
 */
interface FakeClient {
  client: PiStudioClient;
  setCapable(v: boolean): void;
  setGetResult(fn: () => Promise<ViewerSettings>): void;
  setSetResult(fn: (patch: ViewerSettingsPatch) => Promise<ViewerSettings>): void;
  readonly setCalls: ViewerSettingsPatch[];
}

async function defaultGetResult(): Promise<ViewerSettings> {
  return { version: 1, viewers: {} };
}

function defaultSetResult(patch: ViewerSettingsPatch): Promise<ViewerSettings> {
  return Promise.resolve({ version: 1, viewers: patch as ViewerSettings["viewers"] });
}

function makeFakeClient(opts: { capable?: boolean } = {}): FakeClient {
  let capable = opts.capable ?? true;
  let getImpl: () => Promise<ViewerSettings> = defaultGetResult;
  let setImpl: (patch: ViewerSettingsPatch) => Promise<ViewerSettings> = defaultSetResult;
  const setCalls: ViewerSettingsPatch[] = [];

  const client = {
    hasViewerSettingsCapability: () => capable,
    getViewerSettings: () => getImpl(),
    setViewerSettings: (patch: ViewerSettingsPatch) => {
      setCalls.push(patch);
      return setImpl(patch);
    },
    onViewerSettingsUpdate: () => () => {},
  } as unknown as PiStudioClient;

  return {
    client,
    setCapable(v) {
      capable = v;
    },
    setGetResult(fn) {
      getImpl = fn;
    },
    setSetResult(fn) {
      setImpl = fn;
    },
    get setCalls() {
      return setCalls;
    },
  };
}

beforeEach(() => {
  useViewerSettingsStore.getState().reset();
  useConnectionStore.setState({ client: null });
  resetToastStoreForTests();
});

describe("viewer-settings-store", () => {
  it("fresh store: unhydrated; molviewer reads off, pdfviewer and unknown ids read on", () => {
    const state = useViewerSettingsStore.getState();
    expect(state.loaded).toBe(false);
    expect(state.isViewerEnabled("molviewer")).toBe(false);
    expect(isViewerEnabled("molviewer")).toBe(false);
    expect(state.isViewerEnabled("pdfviewer")).toBe(true);
    expect(isViewerEnabled("pdfviewer")).toBe(true);
    expect(state.isViewerEnabled("anything")).toBe(true);
    expect(isViewerEnabled("anything")).toBe(true);
  });

  it("hydrate() against a daemon reporting a disabled viewer sets loaded/capable and the per-id read", async () => {
    const fake = makeFakeClient();
    fake.setGetResult(async () => ({
      version: 1,
      viewers: { molviewer: { enabled: false } },
    }));
    useConnectionStore.setState({ client: fake.client });

    await useViewerSettingsStore.getState().hydrate();

    const state = useViewerSettingsStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.capable).toBe(true);
    expect(state.isViewerEnabled("molviewer")).toBe(false);
    expect(state.isViewerEnabled("other")).toBe(true);
  });

  it("hydrate() against a capability-free daemon issues no RPC and keeps the defaults", async () => {
    const fake = makeFakeClient({ capable: false });
    let getCalls = 0;
    fake.setGetResult(async () => {
      getCalls++;
      return { version: 1, viewers: {} };
    });
    useConnectionStore.setState({ client: fake.client });

    await useViewerSettingsStore.getState().hydrate();

    expect(getCalls).toBe(0);
    const state = useViewerSettingsStore.getState();
    expect(state.capable).toBe(false);
    expect(state.loaded).toBe(true);
    expect(state.isViewerEnabled("molviewer")).toBe(false);
    expect(state.isViewerEnabled("pdfviewer")).toBe(true);
  });

  it("hydrate() on RPC failure keeps the defaults but still sets loaded — a failed fetch must not wedge tab restore", async () => {
    const fake = makeFakeClient();
    fake.setGetResult(async () => {
      throw new Error("network error");
    });
    useConnectionStore.setState({ client: fake.client });

    await useViewerSettingsStore.getState().hydrate();

    const state = useViewerSettingsStore.getState();
    expect(state.loaded).toBe(true);
    expect(state.isViewerEnabled("molviewer")).toBe(false);
    expect(state.isViewerEnabled("pdfviewer")).toBe(true);
  });

  it("hydrate() with an empty document keeps the defaults; an explicit row wins", async () => {
    const fake = makeFakeClient();
    useConnectionStore.setState({ client: fake.client });
    await useViewerSettingsStore.getState().hydrate();
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(false);
    expect(useViewerSettingsStore.getState().isViewerEnabled("pdfviewer")).toBe(true);

    useViewerSettingsStore.getState().applyUpdate({
      version: 1,
      viewers: { molviewer: { enabled: true }, pdfviewer: { enabled: false } },
    });
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(true);
    expect(useViewerSettingsStore.getState().isViewerEnabled("pdfviewer")).toBe(false);
  });

  it("setConfig with no row sends the viewer's default enabled, never leaving it to the daemon", async () => {
    const fake = makeFakeClient();
    useConnectionStore.setState({ client: fake.client });

    await useViewerSettingsStore.getState().setConfig("molviewer", { a: 1 });
    await useViewerSettingsStore.getState().setConfig("pdfviewer", { b: 2 });

    expect(fake.setCalls).toEqual([
      { molviewer: { enabled: false, config: { a: 1 } } },
      { pdfviewer: { enabled: true, config: { b: 2 } } },
    ]);
  });

  it("setConfig keeps an existing row's enabled value", async () => {
    const fake = makeFakeClient();
    useConnectionStore.setState({ client: fake.client });
    useViewerSettingsStore.setState({
      loaded: true,
      capable: true,
      viewers: { molviewer: { enabled: true } },
    });

    await useViewerSettingsStore.getState().setConfig("molviewer", { a: 1 });

    expect(fake.setCalls).toEqual([{ molviewer: { enabled: true, config: { a: 1 } } }]);
  });

  it("applyUpdate replaces viewers wholesale — a row present locally but absent from the push is gone", () => {
    useViewerSettingsStore.setState({
      loaded: true,
      capable: true,
      viewers: { molviewer: { enabled: false }, other: { enabled: false } },
    });

    useViewerSettingsStore.getState().applyUpdate({
      version: 1,
      viewers: { molviewer: { enabled: false } },
    });

    const state = useViewerSettingsStore.getState();
    expect(state.viewers).toEqual({ molviewer: { enabled: false } });
    expect(state.isViewerEnabled("other")).toBe(true);
  });

  it("setEnabled flips state before the RPC resolves, then reconciles with the effective document", async () => {
    const fake = makeFakeClient();
    const { promise: setPromise, resolve: resolveSet } = Promise.withResolvers<ViewerSettings>();
    fake.setSetResult(() => setPromise);
    useConnectionStore.setState({ client: fake.client });

    const pending = useViewerSettingsStore.getState().setEnabled("molviewer", false);
    // Optimistic flip already visible before the RPC settles.
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(false);

    resolveSet({ version: 1, viewers: { molviewer: { enabled: false, config: { x: 1 } } } });
    await pending;

    expect(useViewerSettingsStore.getState().viewers["molviewer"]).toEqual({
      enabled: false,
      config: { x: 1 },
    });
    expect(fake.setCalls).toEqual([{ molviewer: { enabled: false } }]);
  });

  it("setEnabled restores the exact prior value on rejection, including restoring 'no row at all'", async () => {
    const fake = makeFakeClient();
    fake.setSetResult(async () => {
      throw new Error("rejected");
    });
    useConnectionStore.setState({ client: fake.client });

    // No row exists yet for "molviewer" before the call.
    expect(useViewerSettingsStore.getState().viewers["molviewer"]).toBeUndefined();

    await useViewerSettingsStore.getState().setEnabled("molviewer", false);

    expect(useViewerSettingsStore.getState().viewers["molviewer"]).toBeUndefined();
  });

  it("setEnabled restores a pre-existing row's exact prior value on rejection", async () => {
    const fake = makeFakeClient();
    fake.setSetResult(async () => {
      throw new Error("rejected");
    });
    useConnectionStore.setState({ client: fake.client });
    useViewerSettingsStore.setState({
      loaded: true,
      capable: true,
      viewers: { molviewer: { enabled: true, config: { theme: "dark" } } },
    });

    await useViewerSettingsStore.getState().setEnabled("molviewer", false);

    expect(useViewerSettingsStore.getState().viewers["molviewer"]).toEqual({
      enabled: true,
      config: { theme: "dark" },
    });
  });

  it("setEnabled surfaces a toast when the RPC is rejected", async () => {
    const fake = makeFakeClient();
    fake.setSetResult(async () => {
      throw new Error("rejected");
    });
    useConnectionStore.setState({ client: fake.client });

    expect(useToastStore.getState().toasts).toEqual([]);
    await useViewerSettingsStore.getState().setEnabled("molviewer", false);

    expect(useToastStore.getState().toasts).toHaveLength(1);
    expect(useToastStore.getState().toasts[0]?.variant).toBe("error");
  });

  it("setEnabled does not toast when there is no client (nothing was ever sent)", async () => {
    await useViewerSettingsStore.getState().setEnabled("molviewer", false);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("setEnabled does not toast on success", async () => {
    const fake = makeFakeClient();
    useConnectionStore.setState({ client: fake.client });
    await useViewerSettingsStore.getState().setEnabled("molviewer", false);
    expect(useToastStore.getState().toasts).toEqual([]);
  });

  it("reset() returns to the unhydrated state; a subsequent hydrate re-populates it", async () => {
    const fake = makeFakeClient();
    fake.setGetResult(async () => ({
      version: 1,
      viewers: { molviewer: { enabled: false } },
    }));
    useConnectionStore.setState({ client: fake.client });
    await useViewerSettingsStore.getState().hydrate();
    expect(useViewerSettingsStore.getState().loaded).toBe(true);

    useViewerSettingsStore.getState().reset();
    expect(useViewerSettingsStore.getState().loaded).toBe(false);
    expect(useViewerSettingsStore.getState().viewers).toEqual({});

    await useViewerSettingsStore.getState().hydrate();
    expect(useViewerSettingsStore.getState().isViewerEnabled("molviewer")).toBe(false);
  });
});
