import { describe, expect, it } from "vitest";
import type { PrerequisiteState } from "@av-pi-studio/protocol";
import { prerequisiteLine, refetchesPiPackages } from "./prerequisite-line.js";

function state(over: Partial<PrerequisiteState>): PrerequisiteState {
  return { id: "python", title: "Python", state: "ready", ...over };
}

describe("prerequisiteLine", () => {
  it("host: names the path", () => {
    const line = prerequisiteLine(state({ state: "host", path: "/usr/bin/python3" }));
    expect(line.text).toBe("Python for plots: using /usr/bin/python3");
    expect(line.busy).toBe(false);
    expect(line.retry).toBe(false);
  });

  it("installing: step N of 3 and the spinner", () => {
    const steps = ["tool", "python", "packages"].map(
      (step) => prerequisiteLine(state({ state: "installing", step })).text,
    );
    expect(steps).toEqual([
      "Python for plots: installing (step 1 of 3)",
      "Python for plots: installing (step 2 of 3)",
      "Python for plots: installing (step 3 of 3)",
    ]);
    expect(prerequisiteLine(state({ state: "installing", step: "tool" })).busy).toBe(true);
    expect(prerequisiteLine(state({ state: "installing" })).text).toBe(
      "Python for plots: installing",
    );
  });

  it("ready: the version", () => {
    const line = prerequisiteLine(state({ pythonVersion: "3.12.4" }));
    expect(line.text).toBe("Python for plots: ready (Python 3.12.4)");
    expect(line.tone).toBe("success");
  });

  it("failed: the reason's last line, the command, the next try and Try again", () => {
    const line = prerequisiteLine(
      state({
        state: "failed",
        message: "error: x\nNo route to host\n",
        command: "uv pip install numpy",
        retryAt: "2026-12-10T14:05:00Z",
      }),
    );
    expect(line.text).toBe("Python for plots: not set up. No route to host");
    expect(line.command).toBe("uv pip install numpy");
    expect(line.next).toMatch(/^Next automatic try: \d/);
    expect(line.retry).toBe(true);
    expect(line.tone).toBe("danger");
  });

  it("failed without retryAt or command offers neither", () => {
    const line = prerequisiteLine(state({ state: "failed", message: "no space", command: "" }));
    expect(line.next).toBeUndefined();
    expect(line.command).toBeUndefined();
    expect(line.retry).toBe(true);
  });

  it("off, and a state this client does not know", () => {
    expect(prerequisiteLine(state({ state: "off" })).text).toBe(
      "Python for plots: turned off on this daemon",
    );
    expect(prerequisiteLine(state({ state: "paused" })).text).toBe("Python for plots: paused");
  });

  it("an unknown prerequisite shows the daemon's title", () => {
    expect(prerequisiteLine(state({ id: "r", title: "R", state: "off" })).label).toBe("R");
  });
});

describe("refetchesPiPackages", () => {
  it("skips a prerequisite change and refetches for every other reason", () => {
    expect(refetchesPiPackages("prerequisite")).toBe(false);
    for (const reason of ["selection", "sync", "update", "something_new"]) {
      expect(refetchesPiPackages(reason)).toBe(true);
    }
  });
});
