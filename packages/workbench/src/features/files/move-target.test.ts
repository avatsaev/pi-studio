import { describe, expect, it } from "vitest";
import { resolveUploadTarget } from "./move-target.js";

describe("resolveUploadTarget", () => {
  it("resolves an OS-file drop on a directory row to that directory", () => {
    expect(resolveUploadTarget({ kind: "directory", path: "/proj/src" }, "/proj")).toBe(
      "/proj/src",
    );
  });

  it("resolves an OS-file drop on a file row to that file's parent directory", () => {
    expect(resolveUploadTarget({ kind: "file", path: "/proj/src/other.txt" }, "/proj")).toBe(
      "/proj/src",
    );
  });

  it("allows a drop landing on rootPath itself", () => {
    expect(resolveUploadTarget({ kind: "directory", path: "/proj" }, "/proj")).toBe("/proj");
  });

  it("returns null for a row kind other than file/directory", () => {
    expect(resolveUploadTarget({ kind: "loading", path: "/proj/src" }, "/proj")).toBeNull();
  });

  it("returns null when the resolved directory is outside rootPath", () => {
    expect(resolveUploadTarget({ kind: "directory", path: "/other" }, "/proj")).toBeNull();
  });
});
