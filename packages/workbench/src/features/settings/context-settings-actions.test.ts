import { describe, expect, it } from "vitest";
import type {
  ContextCompactionSettings,
  ContextCompactionSettingsPatch,
} from "@av-pi-studio/protocol";
import {
  saveContextSettings,
  withoutPatch,
  type ContextSettingsClient,
} from "./context-settings-actions.js";

const BASE: ContextCompactionSettings = {
  enabled: true,
  methodOrder: "shake_then_summarize",
  thresholdPercent: -1,
  thresholdTokens: -1,
};

function run(client: ContextSettingsClient, patch: ContextCompactionSettingsPatch) {
  const events: string[] = [];
  const applied: ContextCompactionSettings[] = [];
  const result = saveContextSettings(client, patch, {
    applyResult: (settings) => {
      applied.push(settings);
      events.push("apply");
    },
    begin: () => events.push("begin"),
    end: () => events.push("end"),
  });
  return { result, events, applied };
}

describe("saveContextSettings", () => {
  it("shows the change, applies the daemon's effective values, then ends the change", async () => {
    const client: ContextSettingsClient = {
      setContextSettings: async (patch) => ({ ...BASE, ...patch }),
    };
    const { result, events, applied } = run(client, { thresholdPercent: 70 });
    expect(await result).toBeNull();
    expect(events).toEqual(["begin", "apply", "end"]);
    expect(applied[0]!.thresholdPercent).toBe(70);
  });

  it("resolves a message and ends the change (the revert) when the request fails", async () => {
    const client: ContextSettingsClient = {
      setContextSettings: async () => {
        throw new Error("invalid: thresholdTokens out of range");
      },
    };
    const { result, events, applied } = run(client, { thresholdTokens: 1 });
    expect(await result).toBe(
      "Could not save the context settings: invalid: thresholdTokens out of range",
    );
    expect(events).toEqual(["begin", "end"]);
    expect(applied).toEqual([]);
  });
});

describe("withoutPatch", () => {
  it("removes only the keys of the ended patch", () => {
    expect(withoutPatch({ enabled: false, thresholdPercent: 50 }, { enabled: false })).toEqual({
      thresholdPercent: 50,
    });
  });
});
