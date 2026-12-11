import { beforeEach, describe, expect, it } from "vitest";
import type { PiStudioClient } from "@av-pi-studio/client";
import { resetToastStoreForTests, useToastStore } from "@av-pi-studio/ui-library";
import { useDraftStore } from "../../stores/draft-store.js";
import { useQueueActionStore } from "../../stores/queue-action-store.js";
import type { TimelineRow } from "../../timeline/row-model.js";
import type { PendingImage } from "./Attachments.js";
import {
  ALL_NOT_QUEUED_TOAST,
  BUSY_TOAST,
  CANCEL_TIMEOUT_TOAST,
  COMPACTING_TOAST,
  EDIT_FAILED_TOAST,
  NOT_QUEUED_TOAST,
  SEND_ALL_FAILED_TOAST,
  SEND_NOW_FAILED_TOAST,
  canShowRowActions,
  countQueuedRows,
  editQueuedMessage,
  forceQueuedMessage,
  mergeIntoDraft,
  showQueueBar,
  type QueueRowActionsState,
} from "./queue-actions.js";

const image = (data: string): PendingImage => ({
  mimeType: "image/png",
  data,
  thumbUrl: `data:image/png;base64,${data}`,
});

describe("mergeIntoDraft", () => {
  it("gives a blank draft the pulled text alone", () => {
    expect(mergeIntoDraft("", [], { text: "fix the typo" }).text).toBe("fix the typo");
    expect(mergeIntoDraft("  \n ", [], { text: "fix the typo" }).text).toBe("fix the typo");
  });

  it("puts the pulled text first, a blank line, then the held draft", () => {
    expect(mergeIntoDraft("and also this", [], { text: "fix the typo" }).text).toBe(
      "fix the typo\n\nand also this",
    );
  });

  it("adds the pulled images after the attached ones, with a thumbnail from mimeType + data", () => {
    const merged = mergeIntoDraft("", [image("AAA")], {
      text: "t",
      images: [
        { mimeType: "image/jpeg", data: "BBB" },
        { mimeType: "image/png", data: "CCC" },
      ],
    });
    expect(merged.images.map((i) => i.data)).toEqual(["AAA", "BBB", "CCC"]);
    expect(merged.images[1]).toEqual({
      mimeType: "image/jpeg",
      data: "BBB",
      thumbUrl: "data:image/jpeg;base64,BBB",
    });
  });

  it("keeps the attached images when nothing is pulled back with it", () => {
    expect(mergeIntoDraft("d", [image("AAA")], { text: "t" }).images).toEqual([image("AAA")]);
  });
});

const user = (
  id: string,
  overrides: Partial<Extract<TimelineRow, { kind: "user" }>> = {},
): TimelineRow => ({
  kind: "user",
  id: `row-${id}`,
  text: id,
  clientMessageId: id,
  queued: true,
  ...overrides,
});

describe("countQueuedRows / showQueueBar", () => {
  it("counts confirmed queued rows only", () => {
    const rows: TimelineRow[] = [
      user("a"),
      user("b", { pending: true }),
      user("c", { failed: true }),
      user("d", { queued: false }),
      user("e", { clientMessageId: undefined }),
      { kind: "system", id: "s", text: "(canceled)" },
    ];
    expect(countQueuedRows(rows)).toBe(1);
    expect(countQueuedRows([...rows, user("f"), user("g")])).toBe(3);
    expect(countQueuedRows([])).toBe(0);
  });

  it("shows the bar from two queued messages, with the feature on", () => {
    expect(showQueueBar(true, 0)).toBe(false);
    expect(showQueueBar(true, 1)).toBe(false);
    expect(showQueueBar(true, 2)).toBe(true);
    expect(showQueueBar(true, 5)).toBe(true);
    expect(showQueueBar(false, 5)).toBe(false);
  });
});

describe("canShowRowActions", () => {
  const base: QueueRowActionsState = { enabled: true, forcing: false, rowsInFlight: {} };

  it("offers the buttons on a confirmed queued row", () => {
    expect(canShowRowActions(user("a"), base)).toBe(true);
  });

  it("hides them without the feature, on pending, failed and unqueued rows", () => {
    expect(canShowRowActions(user("a"), { ...base, enabled: false })).toBe(false);
    expect(canShowRowActions(user("a", { pending: true }), base)).toBe(false);
    expect(canShowRowActions(user("a", { failed: true }), base)).toBe(false);
    expect(canShowRowActions(user("a", { queued: false }), base)).toBe(false);
  });

  it("hides the row's own buttons while its request runs, every row's while a force runs", () => {
    const own = { ...base, rowsInFlight: { a: true as const } };
    expect(canShowRowActions(user("a"), own)).toBe(false);
    expect(canShowRowActions(user("b"), own)).toBe(true);
    expect(canShowRowActions(user("b"), { ...base, forcing: true })).toBe(false);
  });
});

type Answer = Record<string, unknown>;

/** A daemon answering both queue requests with `answer`, or rejecting when it is an Error. */
function fakeClient(answer: Answer | Error): {
  client: PiStudioClient;
  calls: Array<{ method: string; messageId: string | undefined; agentId: string }>;
} {
  const calls: Array<{ method: string; messageId: string | undefined; agentId: string }> = [];
  const respond = (): Promise<Answer> =>
    answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  const client = {
    agent: (agentId: string) => ({
      retractSteer: (messageId: string) => {
        calls.push({ method: "retract", messageId, agentId });
        return respond();
      },
      forceSteer: (messageId?: string) => {
        calls.push({ method: "force", messageId, agentId });
        return respond();
      },
    }),
  } as unknown as PiStudioClient;
  return { client, calls };
}

const toasts = (): string[] => useToastStore.getState().toasts.map((t) => t.content);
const draft = (): string => useDraftStore.getState().drafts["s1"] ?? "";
const attached = (): string[] => (useDraftStore.getState().images["s1"] ?? []).map((i) => i.data);

beforeEach(() => {
  useDraftStore.setState({ drafts: {}, images: {}, pendingFeedback: {} });
  useQueueActionStore.setState({ rows: {}, forcing: {} });
  resetToastStoreForTests();
});

describe("editQueuedMessage", () => {
  it("merges the pulled-back text and images into the composer as it is when the answer lands", async () => {
    useDraftStore.getState().setDraft("s1", "later thought");
    useDraftStore.getState().setImages("s1", [image("AAA")]);
    const { client, calls } = fakeClient({
      ok: true,
      text: "fix the typo",
      images: [{ mimeType: "image/png", data: "BBB" }],
    });
    await editQueuedMessage(client, "s1", "a1", "m1");
    expect(calls).toEqual([{ method: "retract", messageId: "m1", agentId: "a1" }]);
    expect(draft()).toBe("fix the typo\n\nlater thought");
    expect(attached()).toEqual(["AAA", "BBB"]);
    expect(toasts()).toEqual([]);
  });

  it("reads the draft when the answer arrives, keeping text typed while the request ran", async () => {
    let answer!: (value: Answer) => void;
    const client = {
      agent: () => ({ retractSteer: () => new Promise((resolve) => (answer = resolve)) }),
    } as unknown as PiStudioClient;
    const done = editQueuedMessage(client, "s1", "a1", "m1");
    useDraftStore.getState().setDraft("s1", "typed meanwhile");
    answer({ ok: true, text: "pulled" });
    await done;
    expect(draft()).toBe("pulled\n\ntyped meanwhile");
  });

  it("says the message was already sent on not_queued and leaves the composer alone", async () => {
    useDraftStore.getState().setDraft("s1", "mine");
    const { client } = fakeClient({ ok: false, reason: "not_queued" });
    await editQueuedMessage(client, "s1", "a1", "m1");
    expect(toasts()).toEqual([NOT_QUEUED_TOAST]);
    expect(draft()).toBe("mine");
  });

  it("treats an unknown reason like not_queued", async () => {
    const { client } = fakeClient({ ok: false, reason: "from_the_future" });
    await editQueuedMessage(client, "s1", "a1", "m1");
    expect(toasts()).toEqual([NOT_QUEUED_TOAST]);
  });

  it("toasts a failed request and frees the row", async () => {
    const { client } = fakeClient(new Error("socket closed"));
    await editQueuedMessage(client, "s1", "a1", "m1");
    expect(toasts()).toEqual([EDIT_FAILED_TOAST]);
    expect(useQueueActionStore.getState().rows).toEqual({});
  });

  it("hides the row while its request runs and does not send a second one", async () => {
    let answer!: (value: Answer) => void;
    let requests = 0;
    const client = {
      agent: () => ({
        retractSteer: () => {
          requests++;
          return new Promise((resolve) => (answer = resolve));
        },
      }),
    } as unknown as PiStudioClient;
    const first = editQueuedMessage(client, "s1", "a1", "m1");
    expect(useQueueActionStore.getState().rows).toEqual({ m1: true });
    await editQueuedMessage(client, "s1", "a1", "m1");
    expect(requests).toBe(1);
    answer({ ok: false, reason: "not_queued" });
    await first;
    expect(useQueueActionStore.getState().rows).toEqual({});
  });
});

describe("forceQueuedMessage", () => {
  it("Send now: ok shows nothing, merges nothing", async () => {
    const { client, calls } = fakeClient({ ok: true });
    await forceQueuedMessage(client, "s1", "a1", "m2");
    expect(calls).toEqual([{ method: "force", messageId: "m2", agentId: "a1" }]);
    expect(toasts()).toEqual([]);
    expect(draft()).toBe("");
  });

  it("Send all now sends no message id", async () => {
    const { client, calls } = fakeClient({ ok: true });
    await forceQueuedMessage(client, "s1", "a1");
    expect(calls).toEqual([{ method: "force", messageId: undefined, agentId: "a1" }]);
  });

  it.each([
    ["Send now", "m2", NOT_QUEUED_TOAST],
    ["Send all now", undefined, ALL_NOT_QUEUED_TOAST],
  ])("%s: not_queued toasts its own text", async (_name, messageId, text) => {
    const { client } = fakeClient({ ok: false, reason: "not_queued" });
    await forceQueuedMessage(client, "s1", "a1", messageId);
    expect(toasts()).toEqual([text]);
  });

  it.each([["m2"], [undefined]])("compacting and cancel_timeout toast (%s)", async (messageId) => {
    await forceQueuedMessage(
      fakeClient({ ok: false, reason: "compacting" }).client,
      "s1",
      "a1",
      messageId,
    );
    await forceQueuedMessage(
      fakeClient({ ok: false, reason: "cancel_timeout" }).client,
      "s1",
      "a1",
      messageId,
    );
    expect(toasts()).toEqual([COMPACTING_TOAST, CANCEL_TIMEOUT_TOAST]);
  });

  it.each([["m2"], [undefined]])(
    "busy merges the returned message and says so (%s)",
    async (messageId) => {
      useDraftStore.getState().setDraft("s1", "held");
      const { client } = fakeClient({
        ok: false,
        reason: "busy",
        text: "the oldest",
        images: [{ mimeType: "image/png", data: "ZZZ" }],
      });
      await forceQueuedMessage(client, "s1", "a1", messageId);
      expect(draft()).toBe("the oldest\n\nheld");
      expect(attached()).toEqual(["ZZZ"]);
      expect(toasts()).toEqual([BUSY_TOAST]);
    },
  );

  it("an unknown reason reads as not_queued", async () => {
    await forceQueuedMessage(fakeClient({ ok: false, reason: "??" }).client, "s1", "a1");
    expect(toasts()).toEqual([ALL_NOT_QUEUED_TOAST]);
  });

  it("a failed request toasts the per-action text and releases the agent", async () => {
    const { client } = fakeClient(new Error("timeout"));
    await forceQueuedMessage(client, "s1", "a1", "m2");
    await forceQueuedMessage(client, "s1", "a1");
    expect(toasts()).toEqual([SEND_NOW_FAILED_TOAST, SEND_ALL_FAILED_TOAST]);
    expect(useQueueActionStore.getState().forcing).toEqual({});
  });

  it("marks the agent as forcing while the request runs and never overlaps two", async () => {
    let answer!: (value: Answer) => void;
    let requests = 0;
    const client = {
      agent: () => ({
        forceSteer: () => {
          requests++;
          return new Promise((resolve) => (answer = resolve));
        },
      }),
    } as unknown as PiStudioClient;
    const first = forceQueuedMessage(client, "s1", "a1", "m2");
    expect(useQueueActionStore.getState().forcing).toEqual({ a1: 1 });
    await forceQueuedMessage(client, "s1", "a1");
    expect(requests).toBe(1);
    answer({ ok: true });
    await first;
    expect(useQueueActionStore.getState().forcing).toEqual({});
  });
});
