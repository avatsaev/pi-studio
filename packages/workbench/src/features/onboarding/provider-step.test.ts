import { describe, expect, it } from "vitest";
import { type ProviderAuthInfo } from "@av-pi-studio/protocol";
import {
  type ProviderListView,
  providerConfigured,
  providerLine,
  providerStepShows,
} from "./provider-step.js";

function provider(over: Partial<ProviderAuthInfo> = {}): ProviderAuthInfo {
  return { id: "anthropic", name: "Anthropic", authTypes: ["oauth"], configured: false, ...over };
}

const loaded = (...providers: ProviderAuthInfo[]): ProviderListView => ({
  status: "success",
  data: providers,
});
const PENDING: ProviderListView = { status: "pending", data: undefined };
const FAILED: ProviderListView = { status: "error", data: undefined };

describe("providerStepShows (P5)", () => {
  it("shows only for a list in which every provider is a confirmed `false`", () => {
    expect(providerStepShows(true, loaded(provider(), provider({ id: "b" })))).toBe(true);
    expect(providerStepShows(true, loaded(provider(), provider({ configured: true })))).toBe(false);
    expect(providerStepShows(true, loaded(provider(), provider({ configured: "unknown" })))).toBe(
      false,
    );
  });

  it("is skipped for a daemon without provider login, whatever the list", () => {
    expect(providerStepShows(false, loaded(provider()))).toBe(false);
    expect(providerStepShows(false, PENDING)).toBe(false);
  });

  it("waits for the list, and shows the error with Skip when it failed", () => {
    expect(providerStepShows(true, PENDING)).toBeNull();
    expect(providerStepShows(true, FAILED)).toBe(true);
  });

  it("is skipped for a list with no provider: nothing to log in to", () => {
    expect(providerStepShows(true, loaded())).toBe(false);
  });
});

describe("providerConfigured", () => {
  it("is true once one provider has a credential", () => {
    expect(providerConfigured(undefined)).toBe(false);
    expect(providerConfigured([provider()])).toBe(false);
    expect(providerConfigured([provider({ configured: "unknown" })])).toBe(false);
    expect(providerConfigured([provider(), provider({ id: "b", configured: true })])).toBe(true);
  });
});

describe("providerLine", () => {
  it("names the connected providers", () => {
    expect(
      providerLine(
        true,
        loaded(
          provider({ configured: true }),
          provider({ id: "b", name: "OpenAI", configured: true }),
        ),
      ),
    ).toEqual({ text: "Connected: Anthropic, OpenAI", tone: "success" });
  });

  it("points to Settings when none is connected", () => {
    const line = providerLine(true, loaded(provider()));
    expect(line.tone).toBe("warning");
    expect(line.text).toContain("Settings → Model Providers");
  });

  it("says so when the daemon offers no login, the list is awaited or failed, or a probe did not finish", () => {
    expect(providerLine(false, PENDING).text).toBe("Not offered by this daemon");
    expect(providerLine(true, PENDING).text).toBe("Checking…");
    expect(providerLine(true, FAILED)).toEqual({ text: "Could not check", tone: "danger" });
    expect(providerLine(true, loaded(provider({ configured: "unknown" }))).tone).toBe("muted");
  });
});
