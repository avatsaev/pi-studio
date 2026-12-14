import { describe, expect, it } from "vitest";

import { displayTitle, nextForkTitle } from "./fork-title.js";

describe("displayTitle", () => {
  it("prefers the user's title label, then the stored title, then the folder name", () => {
    expect(displayTitle({ cwd: "/a/proj", labels: { title: "L" }, title: "T" })).toBe("L");
    expect(displayTitle({ cwd: "/a/proj", labels: {}, title: "T" })).toBe("T");
    expect(displayTitle({ cwd: "/a/proj", labels: {} })).toBe("proj");
  });
});

describe("nextForkTitle", () => {
  it("starts at 1 and continues above the highest number in use", () => {
    expect(nextForkTitle("X", ["X", "Y (Fork 7)"])).toBe("X (Fork 1)");
    expect(nextForkTitle("X", ["X (Fork 1)", "X (Fork 3)", undefined])).toBe("X (Fork 4)");
  });

  it("nests: a fork of a fork is its own base", () => {
    expect(nextForkTitle("X (Fork 1)", ["X (Fork 1)", "X (Fork 2)"])).toBe("X (Fork 1) (Fork 1)");
    expect(nextForkTitle("X", ["X (Fork 1) (Fork 5)"])).toBe("X (Fork 1)");
  });

  it("matches the base literally, not as a pattern", () => {
    expect(nextForkTitle("a.c", ["abc (Fork 2)"])).toBe("a.c (Fork 1)");
    expect(nextForkTitle("(x)+", ["(x)+ (Fork 2)"])).toBe("(x)+ (Fork 3)");
  });
});
