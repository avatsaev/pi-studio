import { describe, expect, it } from "vitest";
import { appNameOf, appTitleOf } from "./app-name.js";

describe("the app's name", () => {
  it("is MolAgent for the Scientist and Pi Studio for Coding", () => {
    expect(appNameOf("scientist")).toBe("molagent");
    expect(appNameOf("coding")).toBe("pi-studio");
    expect(appTitleOf(appNameOf("scientist"))).toBe("MolAgent");
    expect(appTitleOf(appNameOf("coding"))).toBe("Pi Studio");
  });
});
