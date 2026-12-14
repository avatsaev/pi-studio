import { describe, expect, it } from "vitest";
import {
  canCreateFolder,
  canOpen,
  joinPath,
  listingState,
  parentPath,
  stateDetail,
  stateMessage,
  type ListingState,
  type ListingStateInput,
} from "./picker-state";

const idle: ListingStateInput = {
  isFetching: false,
  isPlaceholderData: false,
  data: undefined,
  error: null,
};
const dir = (n: number) => ({
  kind: "directory" as const,
  directories: Array.from({ length: n }, () => 0),
});

describe("listingState", () => {
  it("maps every state", () => {
    expect(listingState({ ...idle, isFetching: true })).toBe("loading-first");
    expect(listingState({ ...idle, isFetching: true, isPlaceholderData: true, data: dir(2) })).toBe(
      "loading-next",
    );
    expect(listingState({ ...idle, data: dir(0) })).toBe("empty");
    expect(listingState({ ...idle, data: dir(3) })).toBe("list");
    expect(listingState({ ...idle, data: { kind: "file", directories: [] } })).toBe("file");
    expect(listingState({ ...idle, error: new Error("not_found") })).toBe("not_found");
    expect(listingState({ ...idle, error: new Error("unreadable") })).toBe("unreadable");
    expect(listingState({ ...idle, error: new Error("unsupported") })).toBe("error");
    expect(listingState({ ...idle, error: new Error("socket closed") })).toBe("error");
  });
});

describe("messages and permissions", () => {
  it("gives copy and gates Open / New folder", () => {
    expect(stateMessage("not_found")).toBe("This folder doesn't exist.");
    expect(stateMessage("unreadable")).toBe("Pi Studio can't read this folder.");
    expect(stateMessage("file")).toBe("That's a file, not a folder.");
    expect(stateMessage("error")).toBe("Couldn't load this folder.");
    expect(stateMessage("empty")).toBe("No subfolders");
    expect(stateMessage("list")).toBeNull();
    expect(stateDetail("error", "unsupported")).toBe("unsupported");
    expect(stateDetail("not_found", "not_found")).toBeNull();
    const all: ListingState[] = [
      "loading-first",
      "loading-next",
      "empty",
      "list",
      "not_found",
      "unreadable",
      "file",
      "error",
    ];
    for (const s of all) {
      const allowed = s === "list" || s === "empty";
      expect(canOpen(s)).toBe(allowed);
      expect(canCreateFolder(s)).toBe(allowed);
    }
  });
});

describe("parentPath", () => {
  it("climbs one level and stops at the root", () => {
    expect(parentPath("/home/me")).toBe("/home");
    expect(parentPath("/home")).toBe("/");
    expect(parentPath("/")).toBe("/");
    expect(parentPath("/home/me/")).toBe("/home");
    expect(parentPath("C:\\Users\\me")).toBe("C:\\Users");
    expect(parentPath("C:\\Users")).toBe("C:\\");
  });
});

describe("joinPath", () => {
  it("joins with the path's own separator and never doubles it", () => {
    expect(joinPath("/home/me", "src")).toBe("/home/me/src");
    expect(joinPath("/", "tmp")).toBe("/tmp");
    expect(joinPath("C:\\Users", "me")).toBe("C:\\Users\\me");
    expect(joinPath("C:\\", "Users")).toBe("C:\\Users");
  });
});
