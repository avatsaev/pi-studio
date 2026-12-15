import { describe, expect, it } from "vitest";
import type { ContextCompactionSettings } from "@av-pi-studio/protocol";
import { compactionTrigger } from "./compaction-trigger.js";

function settings(extra: Partial<ContextCompactionSettings> = {}): ContextCompactionSettings {
  return {
    enabled: true,
    methodOrder: "shake_then_summarize",
    thresholdPercent: -1,
    thresholdTokens: -1,
    ...extra,
  };
}

describe("compactionTrigger", () => {
  it("Default is the window less Pi's 16,384-token reserve", () => {
    expect(compactionTrigger(settings(), 200_000)).toBe(183_616);
  });

  it("a percentage applies to the window", () => {
    expect(compactionTrigger(settings({ thresholdPercent: 70 }), 200_000)).toBe(140_000);
  });

  it("a token limit wins over the percentage", () => {
    expect(
      compactionTrigger(settings({ thresholdPercent: 70, thresholdTokens: 100_000 }), 200_000),
    ).toBe(100_000);
  });

  it("a token limit above the window, Auto-Compact off or an unknown window never trigger", () => {
    expect(compactionTrigger(settings({ thresholdTokens: 300_000 }), 200_000)).toBeNull();
    expect(compactionTrigger(settings({ enabled: false }), 200_000)).toBeNull();
    expect(compactionTrigger(settings(), undefined)).toBeNull();
    expect(compactionTrigger(settings(), 0)).toBeNull();
  });
});
