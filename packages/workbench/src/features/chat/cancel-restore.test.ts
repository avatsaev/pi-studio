import { beforeEach, describe, expect, it } from "vitest";
import type { TimelineRow } from "../../timeline/row-model.js";
import {
  arm,
  currentTurnPrompt,
  disarm,
  forgetSession,
  INTENT_TTL_MS,
  MAX_OWN_SENDS,
  onTurnCanceled,
  onTurnEnded,
  ownSendOf,
  recordOwnSend,
} from "./cancel-restore.js";

const S = "s1";
const user = (id: string): TimelineRow => ({
  kind: "user",
  id: `row-${id}`,
  text: id,
  clientMessageId: id,
});
const canceled: TimelineRow = { kind: "system", id: "c", text: "(canceled)" };
const failed: TimelineRow = { kind: "error", id: "e", text: "boom" };
const assistant: TimelineRow = { kind: "assistant", id: "a", text: "hi" } as TimelineRow;

beforeEach(() => {
  forgetSession(S);
  forgetSession("s2");
});

describe("own sends", () => {
  it("keeps only the newest 20 per session", () => {
    for (let i = 0; i < MAX_OWN_SENDS + 5; i++) recordOwnSend(S, `m${i}`, { text: `${i}` });
    expect(ownSendOf(S, "m0")).toBeUndefined();
    expect(ownSendOf(S, "m4")).toBeUndefined();
    expect(ownSendOf(S, "m5")).toBeDefined();
    expect(ownSendOf(S, `m${MAX_OWN_SENDS + 4}`)).toBeDefined();
  });

  it("forgetSession clears the record", () => {
    recordOwnSend(S, "m", { text: "x" });
    forgetSession(S);
    expect(ownSendOf(S, "m")).toBeUndefined();
  });
});

describe("currentTurnPrompt", () => {
  it("is the prompt after the last cancel or error row", () => {
    recordOwnSend(S, "b", { text: "b" });
    expect(currentTurnPrompt([user("a"), canceled, user("b"), assistant], S)).toEqual({
      clientMessageId: "b",
    });
    expect(currentTurnPrompt([user("a"), failed, user("b")], S)).toEqual({ clientMessageId: "b" });
  });

  it("skips a delivered own steer", () => {
    recordOwnSend(S, "p", { text: "p" });
    recordOwnSend(S, "st", { text: "st", steer: true });
    expect(currentTurnPrompt([user("p"), assistant, user("st")], S)).toEqual({
      clientMessageId: "p",
    });
  });

  it("is null with no prompt in the running turn", () => {
    expect(currentTurnPrompt([user("a"), canceled], S)).toBeNull();
    expect(currentTurnPrompt([], S)).toBeNull();
  });
});

describe("restore intent", () => {
  it("never arms a prompt this window did not send, or a steer", () => {
    recordOwnSend(S, "st", { text: "x", steer: true });
    expect(arm(S, "foreign", 0)).toBe(false);
    expect(arm(S, "st", 0)).toBe(false);
    expect(onTurnCanceled(S, 1)).toBeNull();
  });

  it("applies once per arm, with the typed text and images", () => {
    recordOwnSend(S, "m", { text: "", images: [{ mimeType: "image/png", data: "AA" }] });
    expect(arm(S, "m", 0)).toBe(true);
    expect(arm(S, "m", 1)).toBe(true);
    expect(onTurnCanceled(S, 2)).toEqual({
      text: "",
      images: [{ mimeType: "image/png", data: "AA" }],
    });
    expect(onTurnCanceled(S, 3)).toBeNull();
  });

  it("expires after 60 s", () => {
    recordOwnSend(S, "m", { text: "x" });
    arm(S, "m", 0);
    expect(onTurnCanceled(S, INTENT_TTL_MS + 1)).toBeNull();
    arm(S, "m", 0);
    expect(onTurnCanceled(S, INTENT_TTL_MS)).toEqual({ text: "x" });
  });

  it("is cleared by a completed or failed turn, a failed interrupt, or the session going", () => {
    recordOwnSend(S, "m", { text: "x" });
    arm(S, "m", 0);
    onTurnEnded(S);
    expect(onTurnCanceled(S, 1)).toBeNull();
    arm(S, "m", 0);
    disarm(S);
    expect(onTurnCanceled(S, 1)).toBeNull();
  });

  it("is per session", () => {
    recordOwnSend(S, "m", { text: "x" });
    arm(S, "m", 0);
    expect(onTurnCanceled("s2", 1)).toBeNull();
    expect(onTurnCanceled(S, 1)).toEqual({ text: "x" });
  });
});
