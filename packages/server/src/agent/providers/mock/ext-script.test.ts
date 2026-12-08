import { describe, expect, it } from "vitest";

import { EXT_SCRIPT_RECIPES, getExtScriptHelpText, parseExtScript } from "./ext-script.js";

describe("parseExtScript", () => {
  it("returns null for an ordinary prompt or a later mention", () => {
    expect(parseExtScript("hello")).toBeNull();
    expect(parseExtScript("what does #ext custom do?")).toBeNull();
    expect(parseExtScript("#extension")).toBeNull();
    expect(parseExtScript("#extra custom")).toBeNull();
  });

  it("parses every documented recipe, with a case-insensitive sentinel and loose spacing", () => {
    for (const recipe of EXT_SCRIPT_RECIPES) {
      expect(parseExtScript(`#ext ${recipe}`)).toBe(recipe);
    }
    expect(parseExtScript("#EXT idle")).toBe("idle");
    expect(parseExtScript("  #ext   inject  ")).toBe("inject");
  });

  it("treats a bare #ext and an unknown recipe as help", () => {
    expect(parseExtScript("#ext")).toBe("help");
    expect(parseExtScript("#ext banana")).toBe("help");
  });

  it("help text names every recipe", () => {
    for (const recipe of EXT_SCRIPT_RECIPES) {
      expect(getExtScriptHelpText()).toContain(`#ext ${recipe}`);
    }
  });
});
