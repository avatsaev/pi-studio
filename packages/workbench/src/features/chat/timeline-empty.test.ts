import { describe, expect, it } from "vitest";
import { emptyTimelineView } from "./timeline-empty.js";

const base = { hasHistory: false, loaded: false, running: false, showNudge: false };

describe("emptyTimelineView", () => {
  it("is loading, not empty, for a conversation whose window is not loaded — even while running or with the nudge due", () => {
    expect(emptyTimelineView({ ...base, hasHistory: true })).toBe("loading");
    expect(emptyTimelineView({ ...base, hasHistory: true, running: true })).toBe("loading");
    expect(emptyTimelineView({ ...base, hasHistory: true, showNudge: true })).toBe("loading");
  });

  it("is the empty chat for a draft, whether or not its (empty) snapshot arrived", () => {
    expect(emptyTimelineView(base)).toBe("empty");
    expect(emptyTimelineView({ ...base, loaded: true })).toBe("empty");
  });

  it("is empty for a conversation that loaded no row", () => {
    expect(emptyTimelineView({ ...base, hasHistory: true, loaded: true })).toBe("empty");
  });

  it("offers the provider nudge in the empty slot, and nothing while a turn runs", () => {
    expect(emptyTimelineView({ ...base, showNudge: true })).toBe("nudge");
    expect(emptyTimelineView({ ...base, running: true })).toBe("none");
  });
});
