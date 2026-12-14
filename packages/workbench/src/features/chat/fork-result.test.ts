import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RpcError } from "@av-pi-studio/client";
import type { AgentListEntry } from "@av-pi-studio/protocol";
import { useToastStore } from "@av-pi-studio/ui-library";
import {
  applyForkError,
  applyForkSuccess,
  FORK_BUSY_TOAST,
  FORK_GENERIC_ERROR_TOAST,
  FORK_INVALID_ENTRY_TOAST,
  FORK_NOT_FORKABLE_TOAST,
  forkFailureToast,
} from "./fork-result.js";
import { useDraftStore } from "../../stores/draft-store.js";
import { useLayoutStore } from "../../stores/layout-store.js";
import { useSessionStore, type SessionEntry } from "../../stores/session-store.js";
import { tabIds, useTabStore } from "../../stores/tab-store.js";
import {
  resetAnnouncerStore,
  resetDraftStore,
  resetLayoutStore,
  resetSessionStore,
  resetTabStore,
  resetToastStore,
} from "../../test/reset-stores.js";
import { EMPTY_WINDOW } from "../../timeline/window.js";
import { openChatTab } from "../sessions/open-chat-tab.js";

const CWD = "/work";

function source(overrides: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id: "s1",
    agentId: "a1",
    title: "D18 simulations",
    status: "idle",
    cwd: CWD,
    timeline: EMPTY_WINDOW,
    hasHistory: true,
    ...overrides,
  };
}

/** The daemon's list entry of the forked agent (`list_agents_response.agents[]` shape). */
function forkedAgent(overrides: Record<string, unknown> = {}): AgentListEntry {
  return {
    agentId: "fork-agent-0001",
    status: "idle",
    title: "D18 simulations (Fork 1)",
    cwd: CWD,
    hasHistory: true,
    model: "opus",
    modelProvider: "anthropic",
    thinkingLevel: "high",
    ...overrides,
  };
}

const NEW_SESSION_ID = "s-fork-agent-0";

beforeEach(() => {
  vi.useFakeTimers();
  resetSessionStore();
  resetDraftStore();
  resetTabStore();
  resetLayoutStore();
  resetToastStore();
  resetAnnouncerStore();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("applyForkSuccess", () => {
  it("registers the new session first in the list, with the daemon's title, model and workspace", () => {
    useSessionStore.getState().hydrate(source());
    const focus = vi.fn();

    const id = applyForkSuccess("a1", { agent: forkedAgent(), text: "message 3" }, focus);

    expect(id).toBe(NEW_SESSION_ID);
    const { order, sessions } = useSessionStore.getState();
    expect(order).toEqual([NEW_SESSION_ID, "s1"]);
    expect(sessions[NEW_SESSION_ID]).toMatchObject({
      agentId: "fork-agent-0001",
      title: "D18 simulations (Fork 1)",
      cwd: CWD,
      status: "idle",
      hasHistory: true,
      model: "opus",
      modelProvider: "anthropic",
      thinkingLevel: "high",
    });
  });

  it("opens and activates its chat tab and focuses its composer", () => {
    useSessionStore.getState().hydrate(source());
    const focus = vi.fn();

    applyForkSuccess("a1", { agent: forkedAgent(), text: "message 3" }, focus);

    expect(useTabStore.getState().tabs.map((t) => t.id)).toEqual([tabIds.chat(NEW_SESSION_ID)]);
    expect(useTabStore.getState().activeTabId).toBe(tabIds.chat(NEW_SESSION_ID));
    expect(useSessionStore.getState().activeSessionId).toBe(NEW_SESSION_ID);
    expect(focus.mock.calls).toEqual([[NEW_SESSION_ID]]);
  });

  it("fills the NEW session's draft with the message text and images, never the source's", () => {
    useSessionStore.getState().hydrate(source());
    useDraftStore.getState().setDraft("s1", "my in-progress draft");

    applyForkSuccess(
      "a1",
      {
        agent: forkedAgent(),
        text: "message 3",
        images: [{ mimeType: "image/png", data: "AAAA" }],
      },
      vi.fn(),
    );

    const drafts = useDraftStore.getState();
    expect(drafts.drafts[NEW_SESSION_ID]).toBe("message 3");
    expect(drafts.images[NEW_SESSION_ID]).toEqual([
      { mimeType: "image/png", data: "AAAA", thumbUrl: "data:image/png;base64,AAAA" },
    ]);
    // The source keeps exactly what it had.
    expect(drafts.drafts["s1"]).toBe("my in-progress draft");
    expect(drafts.images["s1"]).toBeUndefined();
  });

  it("prefills an image-only message with its images and no text", () => {
    useSessionStore.getState().hydrate(source());

    applyForkSuccess(
      "a1",
      {
        agent: forkedAgent(),
        text: "",
        images: [{ mimeType: "image/png", data: "AAAA" }],
      },
      vi.fn(),
    );

    const drafts = useDraftStore.getState();
    expect(drafts.drafts[NEW_SESSION_ID]).toBeUndefined();
    expect(drafts.images[NEW_SESSION_ID]).toHaveLength(1);
  });

  it("opens the tab in the pane of the source's tab, not in the focused pane", () => {
    useSessionStore.getState().hydrate(source());
    openChatTab(source(), null);
    const layout = useLayoutStore.getState();
    const sourcePane = layout.paneOfTab(CWD, tabIds.chat("s1"));
    expect(sourcePane).not.toBeNull();
    // Focus moves to a second pane; the fork still lands next to its source.
    const otherPane = layout.splitEmpty(CWD, sourcePane ?? "", "right");
    expect(otherPane).not.toBeNull();

    applyForkSuccess("a1", { agent: forkedAgent(), text: "m" }, vi.fn());

    const after = useLayoutStore.getState();
    expect(after.paneOfTab(CWD, tabIds.chat(NEW_SESSION_ID))).toBe(sourcePane);
    expect(after.paneOfTab(CWD, tabIds.chat("s1"))).toBe(sourcePane);
  });

  it("leaves the source session and its tab untouched", () => {
    const original = source();
    useSessionStore.getState().hydrate(original);
    openChatTab(original, null);

    applyForkSuccess("a1", { agent: forkedAgent(), text: "m" }, vi.fn());

    expect(useSessionStore.getState().sessions["s1"]).toEqual(original);
    expect(useTabStore.getState().tabs.some((t) => t.id === tabIds.chat("s1"))).toBe(true);
  });

  it("does not reset a session already known for the new agent", () => {
    useSessionStore.getState().hydrate(source());
    applyForkSuccess("a1", { agent: forkedAgent(), text: "m" }, vi.fn());
    useSessionStore.getState().setStatusByAgentId("fork-agent-0001", "running");

    applyForkSuccess("a1", { agent: forkedAgent(), text: "m" }, vi.fn());

    expect(useSessionStore.getState().sessions[NEW_SESSION_ID]?.status).toBe("running");
    expect(useSessionStore.getState().order).toEqual([NEW_SESSION_ID, "s1"]);
  });

  it("toasts and opens nothing when the answer carries an agent without an id", () => {
    useSessionStore.getState().hydrate(source());
    const focus = vi.fn();

    expect(applyForkSuccess("a1", { agent: { agentId: "" }, text: "m" }, focus)).toBeNull();

    expect(useToastStore.getState().toasts.map((t) => t.content)).toEqual([
      FORK_GENERIC_ERROR_TOAST,
    ]);
    expect(useSessionStore.getState().order).toEqual(["s1"]);
    expect(useTabStore.getState().tabs).toEqual([]);
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("forkFailureToast", () => {
  it("maps not_forkable, busy and invalid_entry by RPC code", () => {
    expect(forkFailureToast(new RpcError("x", "r", "not_forkable"))).toBe(FORK_NOT_FORKABLE_TOAST);
    expect(forkFailureToast(new RpcError("x", "r", "busy"))).toBe(FORK_BUSY_TOAST);
    expect(forkFailureToast(new RpcError("x", "r", "invalid_entry"))).toBe(
      FORK_INVALID_ENTRY_TOAST,
    );
  });

  it("maps the daemon's `<code>: …` message when the RPC code is the generic handler one", () => {
    expect(
      forkFailureToast(new RpcError("not_forkable: nothing saved", "r", "handler_error")),
    ).toBe(FORK_NOT_FORKABLE_TOAST);
    expect(forkFailureToast(new RpcError("busy: agent a1 is running", "r", "handler_error"))).toBe(
      FORK_BUSY_TOAST,
    );
    expect(
      forkFailureToast(new RpcError("invalid_entry: entry e1 is not a user message", "r")),
    ).toBe(FORK_INVALID_ENTRY_TOAST);
  });

  it("shows any other message as it came, and a generic one when there is none", () => {
    expect(forkFailureToast(new Error("socket closed: gone"))).toBe(
      "Couldn't fork: socket closed: gone",
    );
    expect(forkFailureToast("not an Error")).toBe(FORK_GENERIC_ERROR_TOAST);
    expect(forkFailureToast(new Error(""))).toBe(FORK_GENERIC_ERROR_TOAST);
  });
});

describe("applyForkError", () => {
  it("toasts the mapped message and writes no draft", () => {
    useSessionStore.getState().hydrate(source());

    applyForkError(new RpcError("not_forkable: no file", "r", "handler_error"));

    expect(useToastStore.getState().toasts.map((t) => t.content)).toEqual([
      FORK_NOT_FORKABLE_TOAST,
    ]);
    expect(useDraftStore.getState().drafts).toEqual({});
  });
});
