import { describe, expect, it, vi } from "vitest";

import { type Ipc, type IpcEvents } from "./ipc.js";
import {
  createDesktopOnboarding,
  HostOnboardingError,
  parseOnboardingView,
  parseSelectedStorage,
  TOUR_EVENT,
} from "./onboarding.js";
import { createDesktopStorage } from "./storage.js";

const build = (
  answer: unknown = null,
  boot: Parameters<typeof createDesktopOnboarding>[0] = { stage: "new", forced: false },
) => {
  const invoke = vi.fn<Ipc["invoke"]>(async () => answer);
  const stop = vi.fn<() => void>();
  const listen = vi.fn<IpcEvents["listen"]>(async () => stop);
  const storage = createDesktopStorage({ old: "1", keep: "x" }, async () => undefined, () => undefined);
  const log = vi.fn<(message: string, error: unknown) => void>();
  const onboarding = createDesktopOnboarding(boot, { invoke, listen }, storage, log);
  return { onboarding, invoke, listen, stop, storage, log };
};

describe("parseOnboardingView", () => {
  it("accepts the spec's shape", () => {
    expect(parseOnboardingView({ stage: "new", forced: false })).toEqual({ stage: "new", forced: false });
    expect(parseOnboardingView({ stage: "existing", forced: true, localDownloadBytes: 1234 })).toEqual({
      stage: "existing",
      forced: true,
      localDownloadBytes: 1234,
    });
    expect(parseOnboardingView({ stage: "done", forced: false })).toEqual({ stage: "done", forced: false });
  });

  it("refuses every other shape", () => {
    for (const value of [
      undefined,
      null,
      "new",
      {},
      { stage: "new" },
      { forced: false },
      { stage: "other", forced: false },
      { stage: 1, forced: false },
      { stage: "new", forced: "no" },
      { stage: "new", forced: false, localDownloadBytes: "1" },
      { stage: "new", forced: false, localDownloadBytes: -1 },
      { stage: "new", forced: false, localDownloadBytes: 1.5 },
      { stage: "new", forced: false, localDownloadBytes: null },
    ]) {
      expect(parseOnboardingView(value)).toBeNull();
    }
  });
});

describe("parseSelectedStorage", () => {
  it("wants a record of strings under storage", () => {
    expect(parseSelectedStorage({ storage: { a: "1" } })).toEqual({ a: "1" });
    expect(parseSelectedStorage({ storage: {} })).toEqual({});
    for (const value of [null, {}, { storage: null }, { storage: { a: 1 } }, { storage: [] }]) {
      expect(parseSelectedStorage(value)).toBeNull();
    }
  });
});

describe("createDesktopOnboarding", () => {
  it("starts from the boot view", () => {
    const { onboarding } = build(null, { stage: "existing", forced: true, localDownloadBytes: 9 });
    expect(onboarding.current()).toEqual({ stage: "existing", forced: true, localDownloadBytes: 9 });
  });

  it("records and clears the attempt through onboarding_attempt", async () => {
    const { onboarding, invoke } = build();
    await onboarding.setAttempt("d1");
    await onboarding.setAttempt(null);
    expect(invoke).toHaveBeenNthCalledWith(1, "onboarding_attempt", { id: "d1" });
    expect(invoke).toHaveBeenNthCalledWith(2, "onboarding_attempt", { id: null });
  });

  it("select swaps the storage's keys for the answered ones before it resolves", async () => {
    const { onboarding, invoke, storage } = build({ storage: { fresh: "2" } });
    await onboarding.select("d1");
    expect(invoke).toHaveBeenCalledWith("onboarding_select", { id: "d1" });
    expect(storage.get("fresh")).toBe("2");
    expect(storage.get("old")).toBeNull();
    expect(storage.get("keep")).toBeNull();
  });

  it("select rejects on an unexpected answer and leaves the storage alone", async () => {
    const { onboarding, storage } = build({ storage: { a: 1 } });
    await expect(onboarding.select("d1")).rejects.toThrow("unexpected shape");
    expect(storage.get("old")).toBe("1");
  });

  it("finish turns the stage to done and keeps the rest", async () => {
    const { onboarding, invoke } = build(null, { stage: "new", forced: true, localDownloadBytes: 5 });
    await onboarding.finish();
    expect(invoke).toHaveBeenCalledWith("onboarding_finish", {});
    expect(onboarding.current()).toEqual({ stage: "done", forced: true, localDownloadBytes: 5 });
  });

  it("setAppName invokes onboarding_app_name with the name and rejects with the app's refusal", async () => {
    const { onboarding, invoke } = build();
    await onboarding.setAppName("molagent");
    expect(invoke).toHaveBeenCalledWith("onboarding_app_name", { name: "molagent" });
    invoke.mockRejectedValue("write_failed");
    const error: unknown = await onboarding.setAppName("pi-studio").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostOnboardingError);
    expect((error as HostOnboardingError).code).toBe("write_failed");
    expect(onboarding.current()).toEqual({ stage: "new", forced: false });
  });

  it.each(["done", "not_found", "busy"])("a refusal rejects with its code: %s", async (code) => {
    const { onboarding, invoke, storage } = build();
    invoke.mockRejectedValue(code);
    for (const call of [() => onboarding.setAttempt("x"), () => onboarding.select("x")]) {
      const error: unknown = await call().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HostOnboardingError);
      expect((error as HostOnboardingError).code).toBe(code);
    }
    expect(storage.get("old")).toBe("1");
  });

  it("a failed finish leaves the stage", async () => {
    const { onboarding, invoke } = build();
    invoke.mockRejectedValue("disk full");
    await expect(onboarding.finish()).rejects.toThrow("disk full");
    expect(onboarding.current().stage).toBe("new");
  });

  it("onTourRequest listens to onboarding_tour and stops on unsubscribe", async () => {
    const { onboarding, listen, stop } = build();
    const listener = vi.fn<() => void>();
    const off = onboarding.onTourRequest(listener);
    expect(listen).toHaveBeenCalledWith(TOUR_EVENT, expect.any(Function));
    const handler = listen.mock.calls[0]?.[1];
    handler?.(undefined);
    expect(listener).toHaveBeenCalledOnce();
    await Promise.resolve();
    await Promise.resolve();
    off();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("stops at once when unsubscribed before the listener is registered", async () => {
    const { onboarding, stop } = build();
    onboarding.onTourRequest(() => undefined)();
    await Promise.resolve();
    await Promise.resolve();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("logs a listener that could not be registered", async () => {
    const { onboarding, listen, log } = build();
    listen.mockRejectedValue(new Error("no"));
    onboarding.onTourRequest(() => undefined);
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toHaveBeenCalledOnce();
  });
});
