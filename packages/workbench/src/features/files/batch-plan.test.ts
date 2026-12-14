import { describe, expect, it } from "vitest";
import { dropTarget, planCopy, planMove } from "./batch-plan.js";

const statuses = (items: { status: string }[]) => items.map((i) => i.status);

describe("planMove", () => {
  it("classifies no-op, illegal, conflict and ok", () => {
    const plan = planMove(
      ["/p/t/same", "/p/src", "/p/x/dup", "/p/x/new"],
      "/p/t",
      new Set(["dup"]),
    );
    expect(statuses(plan)).toEqual(["noop", "ok", "conflict", "ok"]);
    expect(plan[1]?.destination).toBe("/p/t/src");
  });
  it("marks moving into itself or a descendant illegal", () => {
    expect(statuses(planMove(["/p/a"], "/p/a", new Set()))).toEqual(["illegal"]);
    expect(statuses(planMove(["/p/a"], "/p/a/b", new Set()))).toEqual(["illegal"]);
  });
  it("runs on topmost sources only", () => {
    expect(planMove(["/p/a", "/p/a/x"], "/p/t", new Set()).map((i) => i.source)).toEqual(["/p/a"]);
  });
  it("flags same-basename sources as conflicting with each other", () => {
    expect(statuses(planMove(["/p/a/f", "/p/b/f"], "/p/t", new Set()))).toEqual(["ok", "conflict"]);
  });
});

describe("planCopy", () => {
  it("allows same-parent copy but not into descendant", () => {
    expect(statuses(planCopy(["/p/a/f", "/p/d"], "/p/a"))).toEqual(["ok", "ok"]);
    expect(statuses(planCopy(["/p/d"], "/p/d/sub"))).toEqual(["illegal"]);
    expect(statuses(planCopy(["/p/d"], "/p/d"))).toEqual(["illegal"]);
  });
});

describe("dropTarget", () => {
  const dir = { kind: "directory", path: "/p/t" };
  it("resolves a directory, and a file row to its parent", () => {
    expect(dropTarget(["/p/a", "/p/b"], dir, "/p")).toBe("/p/t");
    expect(dropTarget(["/p/a"], { kind: "file", path: "/p/t/f" }, "/p")).toBe("/p/t");
  });
  it("refuses when any source is the target or its ancestor", () => {
    expect(dropTarget(["/p/a", "/p/t"], dir, "/p")).toBeNull();
    expect(dropTarget(["/p/a", "/p"], dir, "/p")).toBeNull();
  });
  it("refuses outside root and non-entry rows", () => {
    expect(dropTarget(["/p/a"], { kind: "directory", path: "/q" }, "/p")).toBeNull();
    expect(dropTarget(["/p/a"], { kind: "loading", path: "/p/t" }, "/p")).toBeNull();
  });
  it("allows when at least one source moves, refuses when all are same-parent", () => {
    expect(dropTarget(["/p/t/a", "/p/b"], dir, "/p")).toBe("/p/t");
    expect(dropTarget(["/p/t/a", "/p/t/b"], dir, "/p")).toBeNull();
  });
});
