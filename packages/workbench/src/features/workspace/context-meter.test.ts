import { describe, expect, it } from "vitest";
import type { ContextCompactionSettings } from "@av-pi-studio/protocol";
import {
  meterFill,
  meterState,
  meterText,
  meterTitle,
  meterTone,
  meterTrigger,
  meterTriggerNote,
  meterValueNow,
} from "./context-meter.js";

function settings(extra: Partial<ContextCompactionSettings> = {}): ContextCompactionSettings {
  return {
    enabled: true,
    methodOrder: "shake_then_summarize",
    thresholdPercent: -1,
    thresholdTokens: -1,
    ...extra,
  };
}

describe("meterState", () => {
  it("compacting wins over any stats", () => {
    expect(meterState({ contextTokens: 1, contextWindow: 2 }, true)).toEqual({
      kind: "compacting",
    });
  });

  it("is unknown with no data, and with only a window (Pi's null usage after a compaction)", () => {
    expect(meterState(undefined, false)).toEqual({ kind: "unknown" });
    expect(meterState({ contextWindow: 200_000 }, false)).toEqual({ kind: "unknown" });
  });

  it("derives the fraction from tokens / window, including zero tokens", () => {
    expect(meterState({ contextTokens: 84_000, contextWindow: 200_000 }, false)).toEqual({
      kind: "value",
      fraction: 0.42,
      estimated: false,
    });
    expect(meterState({ contextTokens: 0, contextWindow: 200_000 }, false)).toMatchObject({
      fraction: 0,
    });
  });

  it("falls back to percent / 100 (Pi's 0-100 scale) when tokens or window is missing", () => {
    expect(meterState({ contextPercent: 42 }, false)).toEqual({
      kind: "value",
      fraction: 0.42,
      estimated: false,
    });
  });

  it("carries the estimated flag", () => {
    const state = meterState(
      { contextTokens: 14_000, contextWindow: 200_000, contextEstimated: true },
      false,
    );
    expect(state).toMatchObject({ kind: "value", estimated: true });
  });
});

describe("meterTone", () => {
  it("switches at exactly 0.70 and 0.90", () => {
    expect(meterTone(0.6999)).toBe("normal");
    expect(meterTone(0.7)).toBe("warning");
    expect(meterTone(0.8999)).toBe("warning");
    expect(meterTone(0.9)).toBe("danger");
    expect(meterTone(1.2)).toBe("danger");
  });
});

describe("meterTone against a trigger", () => {
  it("warns from 80% of the trigger and turns to danger at it", () => {
    expect(meterTone(0.39, 0.5)).toBe("normal");
    expect(meterTone(0.4, 0.5)).toBe("warning");
    expect(meterTone(0.4999, 0.5)).toBe("warning");
    expect(meterTone(0.5, 0.5)).toBe("danger");
    expect(meterTone(0.8, 0.5)).toBe("danger");
  });

  it("keeps the fixed scale without a trigger", () => {
    expect(meterTone(0.5, null)).toBe("normal");
    expect(meterTone(0.7, undefined)).toBe("warning");
  });
});

describe("meterTrigger", () => {
  it("is the trigger in tokens and as a share of the window", () => {
    expect(meterTrigger(settings({ thresholdTokens: 100_000 }), 200_000)).toEqual({
      tokens: 100_000,
      fraction: 0.5,
    });
  });

  it("is null when nothing triggers or nothing is known", () => {
    expect(meterTrigger(settings({ enabled: false }), 200_000)).toBeNull();
    expect(meterTrigger(settings({ thresholdTokens: 300_000 }), 200_000)).toBeNull();
    expect(meterTrigger(null, 200_000)).toBeNull();
    expect(meterTrigger(settings(), undefined)).toBeNull();
  });
});

describe("meterTriggerNote", () => {
  const window = 200_000;
  const limit = settings({ thresholdTokens: 100_000 });

  it("names the trigger and the method", () => {
    expect(meterTriggerNote(limit, meterTrigger(limit, window), window)).toBe(
      "Auto-compact at 100.0k (50%): shake first, then summarize if still above 80.0k",
    );
    const summarize = settings({ thresholdTokens: 100_000, methodOrder: "summarize_only" });
    expect(meterTriggerNote(summarize, meterTrigger(summarize, window), window)).toBe(
      "Auto-compact at 100.0k (50%): summarize",
    );
  });

  it("says when it is off or never starts, and is silent while unknown", () => {
    const off = settings({ enabled: false });
    expect(meterTriggerNote(off, null, window)).toBe("Auto-compact is off");
    const above = settings({ thresholdTokens: 300_000 });
    expect(meterTriggerNote(above, null, window)).toMatch(/never starts/);
    expect(meterTriggerNote(null, null, window)).toBeUndefined();
    expect(meterTriggerNote(limit, null, undefined)).toBeUndefined();
  });

  it("is the second line of the tooltip while there is a value", () => {
    const stats = { contextTokens: 92_000, contextWindow: window };
    expect(meterTitle(stats, meterState(stats, false), "Auto-compact at 100.0k (50%)")).toBe(
      "92.0k / 200.0k tokens\nAuto-compact at 100.0k (50%)",
    );
    expect(meterTitle(stats, meterState(stats, true), "x")).toBe("Compacting context…");
  });
});

describe("meter presentation", () => {
  const stats = { contextTokens: 84_100, contextWindow: 200_000 };
  const est = { contextTokens: 14_200, contextWindow: 200_000, contextEstimated: true };

  it("text: percent, estimated tilde, unknown dash, compacting", () => {
    expect(meterText(meterState(stats, false))).toBe("42%");
    expect(meterText(meterState({ ...est }, false))).toBe("~7%");
    expect(meterText(meterState(undefined, false))).toBe("—");
    expect(meterText(meterState(stats, true))).toBe("Compacting…");
    expect(meterText(meterState({ contextTokens: 700, contextWindow: 200_000 }, false))).toBe(
      "<1%",
    );
  });

  it("title: absolute tokens, flagged when estimated", () => {
    expect(meterTitle(stats, meterState(stats, false))).toBe("84.1k / 200.0k tokens");
    expect(meterTitle(est, meterState(est, false))).toBe("≈ 14.2k / 200.0k tokens (estimate)");
  });

  it("fill is clamped to 0-1 and aria-valuenow omitted unless there is a value", () => {
    expect(meterFill({ kind: "value", fraction: 1.4, estimated: false })).toBe(1);
    expect(meterFill({ kind: "value", fraction: -1, estimated: false })).toBe(0);
    expect(meterFill({ kind: "unknown" })).toBe(0);
    expect(meterValueNow({ kind: "value", fraction: 0.424, estimated: false })).toBe(42);
    expect(meterValueNow({ kind: "unknown" })).toBeUndefined();
    expect(meterValueNow({ kind: "compacting" })).toBeUndefined();
  });
});
