import { describe, expect, it } from "vitest";
import { stepPrompt } from "./prompt-step.js";

const STARTS = [0, 1000, 2500, 4000];

describe("stepPrompt", () => {
  it("goes to the next prompt below the top of the view", () => {
    expect(stepPrompt(STARTS, 1200, "next")).toBe(2);
  });

  it("moves on from a prompt the view is already at, instead of staying on it", () => {
    expect(stepPrompt(STARTS, 1000, "next")).toBe(2);
    expect(stepPrompt(STARTS, 1001, "next")).toBe(2);
  });

  it("goes back to the top of a prompt that is partly scrolled off before the one above it", () => {
    expect(stepPrompt(STARTS, 1200, "previous")).toBe(1);
  });

  it("moves back from a prompt the view is already at", () => {
    expect(stepPrompt(STARTS, 2500, "previous")).toBe(1);
  });

  it("goes to the end after the last prompt, and nowhere before the first", () => {
    expect(stepPrompt(STARTS, 4000, "next")).toBe("end");
    expect(stepPrompt(STARTS, 4100, "next")).toBe("end");
    expect(stepPrompt(STARTS, 0, "previous")).toBeNull();
  });

  it("has no prompt to step to in a conversation without one", () => {
    expect(stepPrompt([], 300, "previous")).toBeNull();
    expect(stepPrompt([], 300, "next")).toBe("end");
  });
});
