import { describe, expect, it } from "vitest";
import { decodeMovePayload, encodeMovePayload, encodePathRefs } from "./drag-payload.js";

describe("move payload", () => {
  it("round-trips a list of paths", () => {
    expect(decodeMovePayload(encodeMovePayload(["/p/a b", "/p/c\nd"]))).toEqual([
      "/p/a b",
      "/p/c\nd",
    ]);
  });
  it("decodes anything that is not a JSON array of strings to what is usable", () => {
    expect(decodeMovePayload("")).toEqual([]);
    expect(decodeMovePayload("/p/a")).toEqual([]);
    expect(decodeMovePayload('{"a":1}')).toEqual([]);
    expect(decodeMovePayload('["/p/a",3,"","/p/b"]')).toEqual(["/p/a", "/p/b"]);
  });
});

describe("encodePathRefs", () => {
  it("joins every path with newlines, folders with a trailing slash", () => {
    expect(
      encodePathRefs([
        { path: "/p/src", isDirectory: true },
        { path: "/p/a.ts", isDirectory: false },
      ]),
    ).toBe("/p/src/\n/p/a.ts");
  });
  it("is the bare path for one file", () => {
    expect(encodePathRefs([{ path: "/p/a.ts", isDirectory: false }])).toBe("/p/a.ts");
  });
});
