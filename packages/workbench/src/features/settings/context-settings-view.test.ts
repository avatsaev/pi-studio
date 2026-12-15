import { describe, expect, it } from "vitest";
import type { ContextCompactionSettings } from "@av-pi-studio/protocol";
import { contextSettingsView, formatTokens, triggerText } from "./context-settings-view.js";

function settings(extra: Partial<ContextCompactionSettings> = {}): ContextCompactionSettings {
  return {
    enabled: true,
    methodOrder: "shake_then_summarize",
    thresholdPercent: -1,
    thresholdTokens: -1,
    ...extra,
  };
}

describe("formatTokens", () => {
  it("writes whole thousands as K and anything else in full", () => {
    expect(formatTokens(25_000)).toBe("25K");
    expect(formatTokens(200_000)).toBe("200K");
    expect(formatTokens(120_500)).toBe("120,500");
  });
});

describe("triggerText (200K reference window)", () => {
  it("Default is the window less Pi's 16,384-token reserve", () => {
    expect(triggerText(settings())).toBe("On a 200K window, compaction starts at 184K tokens.");
  });

  it("a percentage applies to the window", () => {
    expect(triggerText(settings({ thresholdPercent: 70 }))).toBe(
      "On a 200K window, compaction starts at 140K tokens.",
    );
  });

  it("a token limit wins over the percentage, and says so", () => {
    expect(triggerText(settings({ thresholdPercent: 70, thresholdTokens: 100_000 }))).toBe(
      "On a 200K window, compaction starts at 100K tokens; the token limit overrides the 70% threshold.",
    );
    expect(triggerText(settings({ thresholdTokens: 50_000 }))).toBe(
      "On a 200K window, compaction starts at 50K tokens.",
    );
  });

  it("a token limit above the window never triggers; one equal to it does, as in the daemon", () => {
    for (const limit of [300_000, 500_000]) {
      expect(triggerText(settings({ thresholdPercent: 70, thresholdTokens: limit }))).toContain(
        "is never reached",
      );
    }
    expect(triggerText(settings({ thresholdTokens: 200_000 }))).toBe(
      "On a 200K window, compaction starts at 200K tokens.",
    );
  });

  it("follows the window it is given", () => {
    expect(triggerText(settings({ thresholdTokens: 300_000 }), 1_000_000)).toBe(
      "On a 1000K window, compaction starts at 300K tokens.",
    );
  });

  it("says automatic compaction is off when Auto-Compact is off", () => {
    expect(triggerText(settings({ enabled: false, thresholdPercent: 70 }))).toMatch(/is off/);
  });
});

describe("contextSettingsView", () => {
  it("offers omp's choices with Default first and the daemon's value selected", () => {
    const view = contextSettingsView(settings());
    expect(view.methodOrder.options.map((o) => o.label)).toEqual([
      "Shake, then summarize",
      "Summarize only",
    ]);
    expect(view.thresholdPercent.options.map((o) => o.label)).toEqual([
      "Default",
      "10%",
      "20%",
      "30%",
      "40%",
      "50%",
      "60%",
      "70%",
      "80%",
      "90%",
      "95%",
    ]);
    expect(view.thresholdTokens.options.map((o) => o.label)).toEqual([
      "Default",
      "25K",
      "50K",
      "100K",
      "150K",
      "200K",
      "300K",
      "500K",
    ]);
    expect(view.methodOrder.value).toBe("shake_then_summarize");
    expect(view.thresholdPercent.value).toBe("-1");
    expect(view.thresholdTokens.value).toBe("-1");
  });

  it("describes the chosen option under its select", () => {
    const view = contextSettingsView(
      settings({ methodOrder: "summarize_only", thresholdPercent: 70 }),
    );
    expect(view.methodOrder.description).toBe("Always summarize older history with the model.");
    expect(view.thresholdPercent.description).toBe("Balanced");
    expect(contextSettingsView(settings()).thresholdPercent.description).toBe(
      "Window less its reserve",
    );
    expect(contextSettingsView(settings()).thresholdTokens.description).toBe(
      "Use percentage-based threshold",
    );
    expect(
      contextSettingsView(settings({ thresholdPercent: 10 })).thresholdPercent.description,
    ).toBe("Percent threshold for context maintenance");
  });

  it("disables the three selects, not the switch, while Auto-Compact is off", () => {
    const off = contextSettingsView(settings({ enabled: false }));
    expect(off.enabled).toBe(false);
    expect(off.selectsDisabled).toBe(true);
    expect(contextSettingsView(settings()).selectsDisabled).toBe(false);
  });

  it("keeps a value outside the offered choices, in order", () => {
    const view = contextSettingsView(settings({ thresholdPercent: 75, thresholdTokens: 120_000 }));
    expect(view.thresholdPercent.options.map((o) => o.label).slice(7, 10)).toEqual([
      "70%",
      "75%",
      "80%",
    ]);
    expect(view.thresholdPercent.value).toBe("75");
    expect(view.thresholdTokens.options.map((o) => o.label)).toContain("120K");
    expect(view.thresholdTokens.value).toBe("120000");
  });

  it("lays a pending change over the saved values, trigger line included", () => {
    const view = contextSettingsView(settings(), { thresholdPercent: 50, enabled: false });
    expect(view.thresholdPercent.value).toBe("50");
    expect(view.enabled).toBe(false);
    expect(view.selectsDisabled).toBe(true);
    expect(contextSettingsView(settings(), { thresholdPercent: 50 }).trigger).toBe(
      "On a 200K window, compaction starts at 100K tokens.",
    );
  });
});
