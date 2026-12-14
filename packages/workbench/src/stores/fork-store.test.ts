import { beforeEach, describe, expect, it } from "vitest";
import { useForkStore } from "./fork-store.js";
import type { ForkTarget } from "../features/chat/fork-correlation.js";

function target(id: string, text = `text-${id}`): ForkTarget {
  return { entryId: id, text };
}

// A stand-in for a real DOM node — the store only stores/forwards the reference, so identity is
// all a "node" environment test needs (no jsdom dependency for this file).
const fakeElement = {} as HTMLElement;

beforeEach(() => {
  useForkStore.setState({ dialog: { status: "closed" }, pending: {} });
});

describe("openPicker", () => {
  it("opens the picker with the given message list and the caller's trigger element", () => {
    const messages = [target("e1"), target("e2")];
    useForkStore.getState().openPicker("a1", messages, fakeElement);
    expect(useForkStore.getState().dialog).toEqual({
      status: "picker",
      agentId: "a1",
      messages,
      triggerElement: fakeElement,
    });
  });

  it("close resets to closed", () => {
    useForkStore.getState().openPicker("a1", [target("e1")], null);
    useForkStore.getState().close();
    expect(useForkStore.getState().dialog).toEqual({ status: "closed" });
  });
});

describe("begin / end (one fork in flight per source agent)", () => {
  it("records the clicked row's ordinal", () => {
    expect(useForkStore.getState().begin("a1", 2)).toBe(true);
    expect(useForkStore.getState().pending).toEqual({ a1: { ordinal: 2 } });
  });

  it("refuses a second fork for the same agent and keeps the first one's row", () => {
    useForkStore.getState().begin("a1", 2);
    expect(useForkStore.getState().begin("a1", 0)).toBe(false);
    expect(useForkStore.getState().pending).toEqual({ a1: { ordinal: 2 } });
  });

  it("lets two different source agents fork at the same time", () => {
    expect(useForkStore.getState().begin("a1", null)).toBe(true);
    expect(useForkStore.getState().begin("a2", 1)).toBe(true);
  });

  it("end frees the agent for a retry and leaves the others alone", () => {
    useForkStore.getState().begin("a1", 2);
    useForkStore.getState().begin("a2", null);
    useForkStore.getState().end("a1");
    expect(useForkStore.getState().pending).toEqual({ a2: { ordinal: null } });
    expect(useForkStore.getState().begin("a1", 2)).toBe(true);
  });

  it("end for an agent with nothing in flight changes nothing", () => {
    const before = useForkStore.getState().pending;
    useForkStore.getState().end("a1");
    expect(useForkStore.getState().pending).toBe(before);
  });
});
