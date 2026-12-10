import { describe, expect, it } from "vitest";

import { extensionPackInfoSchema, extensionSyncReportSchema } from "./messages.js";

const pack = { id: "science", title: "Science", description: "d", packages: [] };

describe("pack prerequisites", () => {
  it("accepts every state, optional fields and unknown fields", () => {
    for (const state of ["host", "installing", "ready", "failed", "off"]) {
      const parsed = extensionPackInfoSchema.parse({
        ...pack,
        prerequisites: [{ id: "python", title: "Python", state, retryAt: "t", future: 1 }],
      });
      expect(parsed.prerequisites?.[0]).toMatchObject({ state, future: 1 });
    }
  });

  it("parses an older answer without the field", () => {
    expect(extensionPackInfoSchema.parse(pack).prerequisites).toBeUndefined();
    expect(
      extensionSyncReportSchema.parse({ at: "t", outcome: "ok", installed: [], failures: [] })
        .prerequisites,
    ).toBeUndefined();
  });

  it("carries prerequisites on the sync report", () => {
    const r = extensionSyncReportSchema.parse({
      at: "t",
      outcome: "ok",
      installed: [],
      failures: [],
      prerequisites: [{ id: "python", state: "failed", reason: "offline" }],
    });
    expect(r.prerequisites?.[0]?.reason).toBe("offline");
  });
});
