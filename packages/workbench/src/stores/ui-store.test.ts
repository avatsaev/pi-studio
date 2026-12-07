import { afterEach, describe, expect, it } from "vitest";
import { installHost, resetHostForTests } from "../host/install.js";
import { createTestHost } from "../test/test-host.js";
import { useUiStore } from "./ui-store.js";

afterEach(() => {
  resetHostForTests();
});

describe("appTitle", () => {
  it("is the title of the host the shell installs, and setAppTitle changes it", () => {
    installHost({ ...createTestHost(), app: { title: "MolAgent", version: "1.0.0" } });
    expect(useUiStore.getState().appTitle).toBe("MolAgent");
    useUiStore.getState().setAppTitle("Pi Studio");
    expect(useUiStore.getState().appTitle).toBe("Pi Studio");
  });
});
