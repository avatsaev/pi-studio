import { describe, expect, it } from "vitest";
import { reasoningHeaderLabel } from "./reasoning-header.js";

describe("reasoningHeaderLabel", () => {
  it("reads Thinking while finished and Thinking… while streaming", () => {
    expect(reasoningHeaderLabel(false, 12)).toBe("Thinking · 12 lines");
    expect(reasoningHeaderLabel(true, 3)).toBe("Thinking… · 3 lines");
  });

  it("counts one line and no lines in the singular and plural", () => {
    expect(reasoningHeaderLabel(false, 1)).toBe("Thinking · 1 line");
    expect(reasoningHeaderLabel(false, 0)).toBe("Thinking · 0 lines");
  });
});
