import { describe, expect, it } from "vitest";
import { type AgentUiResolvedEntry } from "@av-pi-studio/client";
import {
  SCIENCE_AGENT_LABEL,
  isScienceAgent,
  leftoverScienceAgents,
  wasDismissed,
  withoutScienceAgents,
} from "./science-agents.js";

const SCIENCE = { [SCIENCE_AGENT_LABEL.key]: SCIENCE_AGENT_LABEL.value };

const mine = { agentId: "mine", labels: SCIENCE };
const stale = { agentId: "stale", labels: SCIENCE };
const chat = { agentId: "chat", labels: { title: "A chat" } };
const bare = { agentId: "bare" };
const otherPurpose = { agentId: "other", labels: { [SCIENCE_AGENT_LABEL.key]: "something-else" } };

describe("isScienceAgent", () => {
  it("is true only for the step's label with the step's value", () => {
    expect(isScienceAgent(mine)).toBe(true);
    expect(isScienceAgent(chat)).toBe(false);
    expect(isScienceAgent(bare)).toBe(false);
    expect(isScienceAgent(otherPurpose)).toBe(false);
  });
});

describe("withoutScienceAgents", () => {
  it("drops the temporary agents and keeps every other agent in order", () => {
    expect(withoutScienceAgents([chat, mine, bare, otherPurpose, stale])).toEqual([
      chat,
      bare,
      otherPurpose,
    ]);
  });
});

describe("leftoverScienceAgents", () => {
  it("selects the labelled agents except the one a running step owns", () => {
    expect(leftoverScienceAgents([chat, mine, stale, bare, otherPurpose], "mine")).toEqual([stale]);
  });

  it("selects every labelled agent when no step runs", () => {
    expect(leftoverScienceAgents([chat, mine, stale], null)).toEqual([mine, stale]);
  });

  it("selects nothing when no agent is labelled", () => {
    expect(leftoverScienceAgents([chat, bare, otherPurpose], null)).toEqual([]);
  });
});

function resolved(overrides: Partial<AgentUiResolvedEntry>): AgentUiResolvedEntry {
  return {
    requestId: "r1",
    agentId: "mine",
    method: "select",
    payload: {},
    createdAt: 1,
    reason: "answered",
    answer: { value: "Molecular dynamics" },
    ...overrides,
  };
}

describe("wasDismissed", () => {
  it("is false for answered dialogs and for none", () => {
    expect(wasDismissed([])).toBe(false);
    expect(
      wasDismissed([
        resolved({}),
        resolved({ requestId: "r2", method: "confirm", answer: { confirmed: false } }),
        resolved({ requestId: "r3", method: "input", answer: undefined }),
      ]),
    ).toBe(false);
  });

  it("is true for a select the user cancelled (answered with no value)", () => {
    expect(wasDismissed([resolved({}), resolved({ requestId: "r2", answer: {} })])).toBe(true);
  });

  it("is true for a confirm answered with neither value", () => {
    expect(wasDismissed([resolved({ method: "confirm", answer: {} })])).toBe(true);
  });

  it("is true for a dialog that ended in any way but an answer", () => {
    for (const reason of ["cancelled", "timeout", "aborted"]) {
      expect(wasDismissed([resolved({ reason, answer: undefined })])).toBe(true);
    }
  });

  it("is false for a select resolved with no answer of this client (answered elsewhere)", () => {
    expect(wasDismissed([resolved({ answer: undefined })])).toBe(false);
  });
});
