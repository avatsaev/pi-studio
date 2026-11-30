import { describe, expect, it } from "vitest";
import { stepKeyAction, stepKeyTarget } from "./step-keys.js";

const key = (name: string, modifiers: Partial<Record<string, boolean>> = {}) => ({
  key: name,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
});

describe("stepKeyAction", () => {
  it("activates the primary button on Enter and goes back on Alt+Left", () => {
    expect(stepKeyAction(key("Enter"), "other")).toBe("primary");
    expect(stepKeyAction(key("ArrowLeft", { altKey: true }), "other")).toBe("back");
    expect(stepKeyAction(key("ArrowLeft", { altKey: true }), "control")).toBe("back");
  });

  it("leaves Enter to a focused button or link", () => {
    expect(stepKeyAction(key("Enter"), "control")).toBeNull();
  });

  it("does nothing in a text field", () => {
    expect(stepKeyAction(key("Enter"), "field")).toBeNull();
    expect(stepKeyAction(key("ArrowLeft", { altKey: true }), "field")).toBeNull();
  });

  it("leaves the arrow keys to a radio group and ignores other chords", () => {
    expect(stepKeyAction(key("ArrowLeft"), "other")).toBeNull();
    expect(stepKeyAction(key("ArrowRight"), "other")).toBeNull();
    expect(stepKeyAction(key("Enter", { ctrlKey: true }), "other")).toBeNull();
    expect(stepKeyAction(key("Enter", { shiftKey: true }), "other")).toBeNull();
    expect(stepKeyAction(key("ArrowRight", { altKey: true }), "other")).toBeNull();
  });
});

const element = (tagName: string, type?: string, isContentEditable = false) => ({
  tagName,
  ...(type === undefined ? {} : { type }),
  isContentEditable,
});

describe("stepKeyTarget", () => {
  it("calls text inputs, textareas, selects and editable content fields", () => {
    expect(stepKeyTarget(element("INPUT", "text"))).toBe("field");
    expect(stepKeyTarget(element("INPUT", "password"))).toBe("field");
    expect(stepKeyTarget(element("INPUT"))).toBe("field");
    expect(stepKeyTarget(element("TEXTAREA"))).toBe("field");
    expect(stepKeyTarget(element("SELECT"))).toBe("field");
    expect(stepKeyTarget(element("DIV", undefined, true))).toBe("field");
  });

  it("does not call a radio card a field: Enter continues from it", () => {
    expect(stepKeyTarget(element("INPUT", "radio"))).toBe("other");
    expect(stepKeyTarget(element("INPUT", "checkbox"))).toBe("other");
  });

  it("calls buttons and links controls, and anything else other", () => {
    expect(stepKeyTarget(element("BUTTON"))).toBe("control");
    expect(stepKeyTarget(element("a"))).toBe("control");
    expect(stepKeyTarget(element("H2"))).toBe("other");
    expect(stepKeyTarget(null)).toBe("other");
  });
});
