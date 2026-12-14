import { beforeEach, describe, expect, it } from "vitest";
import { resetToastStoreForTests, useToastStore } from "@av-pi-studio/ui-library";
import { announceShake } from "./shake-result.js";

const toasts = (): string[] => useToastStore.getState().toasts.map((t) => t.content as string);

beforeEach(() => resetToastStoreForTests());

describe("announceShake", () => {
  it("toasts when there was nothing to shake", () => {
    announceShake({ ok: true, outcome: "nothing_to_shake" });
    expect(toasts()).toEqual(["Nothing to shake: no heavy content outside the last ~4k tokens"]);
  });

  it("is silent for a shake that ran (the divider says so) and for failures (the composer's error line)", () => {
    announceShake({ ok: true, outcome: "shaken" });
    announceShake({ ok: false, reason: "failed", message: "x" });
    announceShake({ ok: false, reason: "running" });
    expect(toasts()).toEqual([]);
  });
});
