import { describe, expect, it } from "vitest";
import { conflictMessage, useConflictStore } from "./conflict-store.js";

describe("conflict store", () => {
  it("resolves the pending prompt with the chosen option and closes it", async () => {
    const pending = useConflictStore.getState().ask({ count: 2, dirName: "src" });
    expect(useConflictStore.getState().request).toEqual({ count: 2, dirName: "src" });
    useConflictStore.getState().resolve("replace");
    await expect(pending).resolves.toBe("replace");
    expect(useConflictStore.getState().request).toBeNull();
  });

  it("cancels a stale prompt when a new one is asked", async () => {
    const first = useConflictStore.getState().ask({ count: 1, dirName: "a" });
    const second = useConflictStore.getState().ask({ count: 3, dirName: "b" });
    await expect(first).resolves.toBe("cancel");
    useConflictStore.getState().resolve("skip");
    await expect(second).resolves.toBe("skip");
  });

  it("words singular and plural counts", () => {
    expect(conflictMessage({ count: 1, dirName: "src" })).toBe("1 item already exists in src");
    expect(conflictMessage({ count: 4, dirName: "src" })).toBe("4 items already exist in src");
  });
});
