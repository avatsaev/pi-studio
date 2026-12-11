import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installHost, resetHostForTests } from "../host/install.js";
import { createTestHost } from "../test/test-host.js";
import { EMPTY_WINDOW } from "../timeline/window.js";
import {
  DRAFT_WRITE_DEBOUNCE_MS,
  DRAFTS_STORAGE_KEY,
  serializeDrafts,
} from "./draft-persistence.js";
import { pruneDraftsToLiveSessions, useDraftStore } from "./draft-store.js";
import { useSessionStore } from "./session-store.js";

const NOW = 1_800_000_000_000;

function install(drafts?: Parameters<typeof serializeDrafts>[0]) {
  const host = createTestHost({
    storage: drafts ? { [DRAFTS_STORAGE_KEY]: serializeDrafts(drafts) } : {},
  });
  installHost(host);
  return host;
}

const storedDrafts = (data: Map<string, string>): unknown =>
  (JSON.parse(data.get(DRAFTS_STORAGE_KEY) ?? "null") as { drafts: unknown } | null)?.drafts;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  resetHostForTests();
  useDraftStore.setState({ drafts: {}, images: {}, pendingFeedback: {} });
  useSessionStore.setState({ sessions: {}, order: [], activeSessionId: null });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("draft store persistence", () => {
  it("seeds the drafts from the installed host's storage", () => {
    install({ "s-abc": { text: "from last time", updatedAt: NOW } });
    expect(useDraftStore.getState().drafts["s-abc"]).toBe("from last time");
  });

  it("writes typing through after the debounce and on replaceDraft", () => {
    const host = install();
    useDraftStore.getState().setDraft("s-1", "typed");
    expect(host.data.has(DRAFTS_STORAGE_KEY)).toBe(false);
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(storedDrafts(host.data)).toEqual({ "s-1": { text: "typed", updatedAt: NOW } });

    useDraftStore.getState().replaceDraft("s-1", "from an extension", false);
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(storedDrafts(host.data)).toEqual({
      "s-1": { text: "from an extension", updatedAt: NOW + DRAFT_WRITE_DEBOUNCE_MS },
    });
  });

  it("removes a session's draft from storage and memory when the session is removed", () => {
    const host = install({ "s-abc": { text: "x", updatedAt: NOW } });
    useSessionStore.getState().hydrate({
      id: "s-abc",
      agentId: "abc",
      title: "t",
      status: "idle",
      cwd: "/w",
      timeline: EMPTY_WINDOW,
      hasHistory: true,
    });
    useSessionStore.getState().remove("s-abc");
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(storedDrafts(host.data)).toEqual({});
    expect(useDraftStore.getState().drafts["s-abc"]).toBeUndefined();
  });

  it("keeps a chat created this page lifetime under the id it will have after a reload", () => {
    const host = install();
    const id = useSessionStore.getState().createSession("/w");
    useSessionStore.getState().bindAgent(id, "0123456789abcdef");
    useDraftStore.getState().setDraft(id, "unsent");
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(storedDrafts(host.data)).toEqual({
      "s-0123456789ab": { text: "unsent", updatedAt: NOW },
    });
  });

  it("prunes stored drafts of sessions the daemon no longer lists", () => {
    const host = install({
      "s-abcdefghijkl": { text: "keep", updatedAt: NOW },
      "s-zzzzzzzzzzzz": { text: "drop", updatedAt: NOW },
    });
    const id = useSessionStore.getState().createSession("/w");
    useSessionStore.getState().bindAgent(id, "abcdefghijkl-and-more");
    pruneDraftsToLiveSessions();
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(storedDrafts(host.data)).toEqual({
      "s-abcdefghijkl": { text: "keep", updatedAt: NOW },
    });
  });
});

const img = (data: string) => ({
  mimeType: "image/png",
  data,
  thumbUrl: `data:image/png;base64,${data}`,
});

describe("draft store images", () => {
  it("keeps images per session, appends in order and removes by index", () => {
    const store = useDraftStore.getState();
    store.addImages("s-1", [img("A")]);
    store.addImages("s-1", [img("B"), img("C")]);
    store.addImages("s-2", [img("Z")]);
    store.removeImage("s-1", 1);
    expect(useDraftStore.getState().images["s-1"]?.map((i) => i.data)).toEqual(["A", "C"]);
    expect(useDraftStore.getState().images["s-2"]?.map((i) => i.data)).toEqual(["Z"]);
    store.setImages("s-1", []);
    expect(useDraftStore.getState().images["s-1"]).toEqual([]);
  });

  it("never writes images to storage", () => {
    const host = install();
    useDraftStore.getState().addImages("s-1", [img("A")]);
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(host.data.has(DRAFTS_STORAGE_KEY)).toBe(false);
  });

  it("drops a removed session's images with its draft", () => {
    useSessionStore.setState({
      sessions: { "s-1": { id: "s-1", agentId: "a" } as never },
      order: ["s-1"],
      activeSessionId: null,
    });
    useDraftStore.getState().addImages("s-1", [img("A")]);
    useSessionStore.getState().remove("s-1");
    expect(useDraftStore.getState().images["s-1"]).toBeUndefined();
  });
});
