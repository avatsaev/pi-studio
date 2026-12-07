import { describe, expect, it } from "vitest";

import { isPackageOff, turnPackageOff, turnPackageOn } from "./package-switch.js";

describe("package on/off", () => {
  it("a bare entry goes off with no filters to keep, and comes back bare", () => {
    const off = turnPackageOff("npm:x");
    expect(off).toEqual({
      entry: { source: "npm:x", extensions: [], skills: [], prompts: [], themes: [] },
      saved: undefined,
    });
    expect(isPackageOff(off.entry)).toBe(true);
    expect(turnPackageOn(off.entry, off.saved)).toBe("npm:x");
  });

  it("keeps the entry's own filters, including an empty one, and puts exactly those back", () => {
    const entry = { source: "npm:x", skills: ["-skills/a"], themes: [] };
    const off = turnPackageOff(entry);
    expect(off.saved).toEqual({ skills: ["-skills/a"], themes: [] });
    expect(turnPackageOn(off.entry, off.saved)).toEqual(entry);
  });

  it("a filter on only some types is not off", () => {
    expect(isPackageOff({ source: "npm:x", extensions: [], prompts: [], themes: [] })).toBe(false);
    expect(isPackageOff("npm:x")).toBe(false);
  });

  it("an entry switched off by hand comes on with every type loading", () => {
    const handOff = { source: "git:h/o/r", extensions: [], skills: [], prompts: [], themes: [] };
    expect(turnPackageOn(handOff, undefined)).toBe("git:h/o/r");
  });
});
