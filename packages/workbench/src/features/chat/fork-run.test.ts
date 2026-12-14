import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { RpcError } from "@av-pi-studio/client";
import type { AgentListEntry } from "@av-pi-studio/protocol";
import { useToastStore } from "@av-pi-studio/ui-library";
import { useDraftStore } from "../../stores/draft-store.js";
import { useForkStore } from "../../stores/fork-store.js";
import { useSessionStore, type SessionEntry } from "../../stores/session-store.js";
import {
  resetAnnouncerStore,
  resetDraftStore,
  resetLayoutStore,
  resetSessionStore,
  resetTabStore,
  resetToastStore,
} from "../../test/reset-stores.js";
import { EMPTY_WINDOW } from "../../timeline/window.js";
import type { ForkTarget } from "./fork-correlation.js";
import { FORK_BUSY_TOAST, FORK_NOT_FORKABLE_TOAST, type ForkResult } from "./fork-result.js";
import { forkFromPicker, forkFromRow, openForkPicker, type ForkClient } from "./fork-run.js";

const MESSAGES: ForkTarget[] = [
  { entryId: "e1", text: "first" },
  { entryId: "e2", text: "second" },
  { entryId: "e3", text: "third" },
];

const FORKED: AgentListEntry = {
  agentId: "fork-agent",
  cwd: "/work",
  title: "Chat (Fork 1)",
  hasHistory: true,
};

function source(): SessionEntry {
  return {
    id: "s1",
    agentId: "a1",
    title: "Chat",
    status: "idle",
    cwd: "/work",
    timeline: EMPTY_WINDOW,
    hasHistory: true,
  };
}

interface FakeClient extends ForkClient {
  fork: Mock<(entryId: string) => Promise<ForkResult>>;
  forkMessages: Mock<() => Promise<{ messages: ForkTarget[] }>>;
}

function fakeClient(
  overrides: Partial<Pick<FakeClient, "fork" | "forkMessages">> = {},
): FakeClient {
  const fork =
    overrides.fork ??
    vi.fn<(entryId: string) => Promise<ForkResult>>(() =>
      Promise.resolve({ agent: FORKED, text: "third" }),
    );
  const forkMessages =
    overrides.forkMessages ??
    vi.fn<() => Promise<{ messages: ForkTarget[] }>>(() => Promise.resolve({ messages: MESSAGES }));
  return { fork, forkMessages, agent: () => ({ fork, forkMessages }) };
}

function click(overrides: Partial<Parameters<typeof forkFromRow>[1]> = {}) {
  return {
    agentId: "a1",
    ordinal: 2,
    confirmedTexts: ["first", "second", "third"],
    hasOlder: false,
    triggerElement: null,
    ...overrides,
  };
}

function toasts(): string[] {
  return useToastStore.getState().toasts.map((t) => t.content as string);
}

beforeEach(() => {
  resetSessionStore();
  resetDraftStore();
  resetTabStore();
  resetLayoutStore();
  resetToastStore();
  resetAnnouncerStore();
  useForkStore.setState({ dialog: { status: "closed" }, pending: {} });
  useSessionStore.getState().hydrate(source());
});

describe("forkFromRow", () => {
  it("forks at once when the row matches, opening the new session and leaving the source draft alone", async () => {
    const client = fakeClient();
    useDraftStore.getState().setDraft("s1", "typing…");
    const focus = vi.fn();

    await forkFromRow(client, click(), focus);

    expect(client.fork.mock.calls).toEqual([["e3"]]);
    expect(useForkStore.getState().dialog).toEqual({ status: "closed" });
    expect(useSessionStore.getState().order[0]).toBe("s-fork-agent");
    expect(useDraftStore.getState().drafts).toEqual({ s1: "typing…", "s-fork-agent": "third" });
    expect(focus.mock.calls).toEqual([["s-fork-agent"]]);
    expect(useForkStore.getState().pending).toEqual({});
    expect(toasts()).toEqual([]);
  });

  it("holds the agent's slot with the clicked ordinal until the fork answers", async () => {
    const answer = Promise.withResolvers<ForkResult>();
    const client = fakeClient({ fork: vi.fn(() => answer.promise) });

    const running = forkFromRow(client, click({ ordinal: 2 }), vi.fn());
    await vi.waitFor(() => expect(client.fork).toHaveBeenCalled());
    expect(useForkStore.getState().pending).toEqual({ a1: { ordinal: 2 } });

    answer.resolve({ agent: FORKED, text: "third" });
    await running;
    expect(useForkStore.getState().pending).toEqual({});
  });

  it("refuses a second click while a fork of the same agent is in flight", async () => {
    const client = fakeClient();
    useForkStore.getState().begin("a1", 0);

    await forkFromRow(client, click(), vi.fn());

    expect(client.forkMessages).not.toHaveBeenCalled();
    expect(client.fork).not.toHaveBeenCalled();
    expect(useForkStore.getState().pending).toEqual({ a1: { ordinal: 0 } });
  });

  it("opens the picker over the fresh list when the row cannot be matched, and forks nothing", async () => {
    const client = fakeClient();

    await forkFromRow(client, click({ confirmedTexts: ["first", "second", "edited"] }), vi.fn());

    expect(client.fork).not.toHaveBeenCalled();
    expect(useForkStore.getState().dialog).toEqual({
      status: "picker",
      agentId: "a1",
      messages: MESSAGES,
      triggerElement: null,
    });
    expect(useForkStore.getState().pending).toEqual({});
  });

  it("matches inside a window with older rows against the tail of the branch", async () => {
    const client = fakeClient();

    await forkFromRow(
      client,
      click({ ordinal: 0, confirmedTexts: ["second", "third"], hasOlder: true }),
      vi.fn(),
    );

    expect(client.fork.mock.calls).toEqual([["e2"]]);
  });

  it("toasts and frees the slot when forkMessages() fails", async () => {
    const client = fakeClient({
      forkMessages: vi.fn(() =>
        Promise.reject(new RpcError("not_forkable: no file", "r", "handler_error")),
      ),
    });

    await forkFromRow(client, click(), vi.fn());

    expect(toasts()).toEqual([FORK_NOT_FORKABLE_TOAST]);
    expect(client.fork).not.toHaveBeenCalled();
    expect(useForkStore.getState().pending).toEqual({});
    expect(useForkStore.getState().dialog).toEqual({ status: "closed" });
  });

  it("toasts and frees the slot when fork() fails, and allows a retry", async () => {
    const client = fakeClient({
      fork: vi.fn(() => Promise.reject(new RpcError("busy: agent a1 is running", "r", "busy"))),
    });

    await forkFromRow(client, click(), vi.fn());

    expect(toasts()).toEqual([FORK_BUSY_TOAST]);
    expect(useSessionStore.getState().order).toEqual(["s1"]);
    expect(useDraftStore.getState().drafts).toEqual({});
    expect(useForkStore.getState().pending).toEqual({});
    expect(useForkStore.getState().begin("a1", 2)).toBe(true);
  });
});

describe("openForkPicker", () => {
  it("opens the picker over the fresh message list", async () => {
    await openForkPicker(fakeClient(), "a1", null);

    expect(useForkStore.getState().dialog).toMatchObject({
      status: "picker",
      agentId: "a1",
      messages: MESSAGES,
    });
    expect(useForkStore.getState().pending).toEqual({});
  });

  it("toasts when the list fails, and opens no picker", async () => {
    const client = fakeClient({
      forkMessages: vi.fn(() => Promise.reject(new RpcError("not_forkable", "r", "not_forkable"))),
    });

    await openForkPicker(client, "a1", null);

    expect(toasts()).toEqual([FORK_NOT_FORKABLE_TOAST]);
    expect(useForkStore.getState().dialog).toEqual({ status: "closed" });
    expect(useForkStore.getState().pending).toEqual({});
  });
});

describe("forkFromPicker", () => {
  it("closes the picker and forks the chosen entry at once", async () => {
    const client = fakeClient();
    useForkStore.getState().openPicker("a1", MESSAGES, null);

    await forkFromPicker(client, "a1", "e2", vi.fn());

    expect(client.fork.mock.calls).toEqual([["e2"]]);
    expect(client.forkMessages).not.toHaveBeenCalled();
    expect(useForkStore.getState().dialog).toEqual({ status: "closed" });
    expect(useSessionStore.getState().order[0]).toBe("s-fork-agent");
    expect(useForkStore.getState().pending).toEqual({});
  });

  it("toasts a stale entry and lets the picker be reopened", async () => {
    const client = fakeClient({
      fork: vi.fn(() =>
        Promise.reject(new RpcError("invalid_entry: entry e2 is not a user message", "r")),
      ),
    });
    useForkStore.getState().openPicker("a1", MESSAGES, null);

    await forkFromPicker(client, "a1", "e2", vi.fn());
    await openForkPicker(fakeClient(), "a1", null);

    expect(toasts()).toHaveLength(1);
    expect(useForkStore.getState().dialog.status).toBe("picker");
  });
});
