import { describe, expect, it } from "vitest";

import { figureDetailsSchema } from "./figure-details.js";

const SHA = "a".repeat(64);

const required = {
  version: 1,
  snapshot: "/home/u/.pi-studio/figures/agent-1/aaaa.png",
  sha256: SHA,
  mimeType: "image/png",
  bytes: 1024,
  title: "Dihedral fit",
  source: "/work/fig/dihedral.png",
};

describe("figureDetailsSchema", () => {
  it("accepts the full shape", () => {
    const full = {
      ...required,
      width: 1600,
      height: 900,
      caption: "RMSE 0.21 kcal/mol.",
      script: "/work/fig/dihedral.py",
      scriptSnapshot: "/home/u/.pi-studio/figures/agent-1/bbbb.py",
      data: "/work/fig/data.csv",
    };
    expect(figureDetailsSchema.parse({ figure: full })).toEqual({ figure: full });
  });

  it("accepts only the required fields", () => {
    expect(figureDetailsSchema.safeParse({ figure: required }).success).toBe(true);
  });

  it("tolerates unknown fields at both levels", () => {
    const parsed = figureDetailsSchema.parse({
      extra: 1,
      figure: { ...required, future: "x" },
    });
    expect(parsed).toMatchObject({ extra: 1, figure: { future: "x" } });
  });

  it("does not reject another version; the workbench decides", () => {
    expect(figureDetailsSchema.safeParse({ figure: { ...required, version: 2 } }).success).toBe(
      true,
    );
  });

  it.each([
    ["a missing snapshot", { ...required, snapshot: undefined }],
    ["a short sha256", { ...required, sha256: "abc" }],
    ["a non-hex sha256", { ...required, sha256: "z".repeat(64) }],
    ["an unknown mime type", { ...required, mimeType: "application/pdf" }],
    ["a missing title", { ...required, title: undefined }],
  ])("rejects %s", (_name, figure) => {
    expect(figureDetailsSchema.safeParse({ figure }).success).toBe(false);
  });

  it("rejects details without a figure", () => {
    expect(figureDetailsSchema.safeParse({}).success).toBe(false);
  });
});
