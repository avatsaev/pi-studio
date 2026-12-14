import { describe, expect, it } from "vitest";
import { explorerKeyAction, isMacPlatform, type KeyLike } from "./explorer-keys.js";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("explorerKeyAction", () => {
  it("maps Ctrl+C/X/V/A on Windows and Linux", () => {
    expect(explorerKeyAction(key("c", { ctrlKey: true }), false)).toBe("copy");
    expect(explorerKeyAction(key("x", { ctrlKey: true }), false)).toBe("cut");
    expect(explorerKeyAction(key("v", { ctrlKey: true }), false)).toBe("paste");
    expect(explorerKeyAction(key("a", { ctrlKey: true }), false)).toBe("selectAll");
  });
  it("maps Cmd+C/X/V/A on macOS and ignores Ctrl there", () => {
    expect(explorerKeyAction(key("c", { metaKey: true }), true)).toBe("copy");
    expect(explorerKeyAction(key("V", { metaKey: true }), true)).toBe("paste");
    expect(explorerKeyAction(key("c", { ctrlKey: true }), true)).toBeNull();
    expect(explorerKeyAction(key("c", { metaKey: true }), false)).toBeNull();
  });
  it("maps Delete everywhere and Cmd+Backspace only on macOS", () => {
    expect(explorerKeyAction(key("Delete"), false)).toBe("delete");
    expect(explorerKeyAction(key("Delete"), true)).toBe("delete");
    expect(explorerKeyAction(key("Backspace", { metaKey: true }), true)).toBe("delete");
    expect(explorerKeyAction(key("Backspace", { ctrlKey: true }), false)).toBeNull();
    expect(explorerKeyAction(key("Backspace"), true)).toBeNull();
  });
  it("maps a bare Escape", () => {
    expect(explorerKeyAction(key("Escape"), false)).toBe("escape");
    expect(explorerKeyAction(key("Escape", { ctrlKey: true }), false)).toBeNull();
  });
  it("ignores Alt and Shift combinations and unrelated keys", () => {
    expect(explorerKeyAction(key("c", { ctrlKey: true, shiftKey: true }), false)).toBeNull();
    expect(explorerKeyAction(key("c", { ctrlKey: true, altKey: true }), false)).toBeNull();
    expect(explorerKeyAction(key("Delete", { shiftKey: true }), false)).toBeNull();
    expect(explorerKeyAction(key("c"), false)).toBeNull();
    expect(explorerKeyAction(key("z", { ctrlKey: true }), false)).toBeNull();
  });
});

describe("isMacPlatform", () => {
  it("is true for Apple platforms only", () => {
    expect(isMacPlatform("MacIntel")).toBe(true);
    expect(isMacPlatform("iPhone")).toBe(true);
    expect(isMacPlatform("Linux x86_64")).toBe(false);
    expect(isMacPlatform("Win32")).toBe(false);
  });
});
