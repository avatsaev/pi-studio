import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_MAX_AGE_MS,
  DRAFT_MAX_ENTRIES,
  DRAFT_WRITE_DEBOUNCE_MS,
  DRAFTS_STORAGE_KEY,
  createDraftPersistence,
  parseDrafts,
  pruneDrafts,
  serializeDrafts,
  sessionDraftKey,
  type PersistedDrafts,
} from "./draft-persistence.js";

const NOW = 1_800_000_000_000;

describe("parseDrafts", () => {
  it("reads a valid record", () => {
    const record = { version: 1, drafts: { a: { text: "hi", updatedAt: 5 } } };
    expect(parseDrafts(JSON.stringify(record))).toEqual({
      drafts: { a: { text: "hi", updatedAt: 5 } },
      ok: true,
    });
  });

  it("treats a missing record as a normal first run", () => {
    expect(parseDrafts(null)).toEqual({ drafts: {}, ok: true });
  });

  it.each([
    ["not json", "{nope"],
    ["a number", "7"],
    ["null", "null"],
    ["an array", "[]"],
    ["a wrong version", JSON.stringify({ version: 2, drafts: {} })],
    ["no version", JSON.stringify({ drafts: {} })],
    ["drafts missing", JSON.stringify({ version: 1 })],
    ["drafts an array", JSON.stringify({ version: 1, drafts: [] })],
    ["drafts a string", JSON.stringify({ version: 1, drafts: "x" })],
  ])("yields no drafts for %s", (_name, raw) => {
    expect(parseDrafts(raw)).toEqual({ drafts: {}, ok: false });
  });

  it("drops only the malformed entries", () => {
    const raw = JSON.stringify({
      version: 1,
      drafts: {
        good: { text: "keep", updatedAt: 1 },
        noText: { updatedAt: 1 },
        textNumber: { text: 3, updatedAt: 1 },
        stringTime: { text: "x", updatedAt: "1" },
        nullEntry: null,
        arrayEntry: [],
      },
    });
    expect(parseDrafts(raw)).toEqual({
      drafts: { good: { text: "keep", updatedAt: 1 } },
      ok: false,
    });
  });
});
const live = (...ids: string[]): ReadonlySet<string> => new Set(ids);

describe("pruneDrafts", () => {
  it("returns the same object when nothing is dropped", () => {
    const drafts: PersistedDrafts = { a: { text: "x", updatedAt: NOW } };
    expect(pruneDrafts(drafts, live("a"), NOW)).toBe(drafts);
  });

  it("drops empty and blank drafts", () => {
    const drafts: PersistedDrafts = {
      a: { text: "", updatedAt: NOW },
      b: { text: " \n\t", updatedAt: NOW },
      c: { text: "text", updatedAt: NOW },
    };
    expect(Object.keys(pruneDrafts(drafts, null, NOW))).toEqual(["c"]);
  });

  it("drops drafts of sessions that no longer exist", () => {
    const drafts: PersistedDrafts = {
      a: { text: "x", updatedAt: NOW },
      gone: { text: "y", updatedAt: NOW },
    };
    expect(Object.keys(pruneDrafts(drafts, live("a"), NOW))).toEqual(["a"]);
  });

  it("keeps every session when the live set is not known yet", () => {
    const drafts: PersistedDrafts = { x: { text: "x", updatedAt: NOW } };
    expect(pruneDrafts(drafts, null, NOW)).toBe(drafts);
  });

  it("drops drafts older than 30 days and keeps the boundary", () => {
    const drafts: PersistedDrafts = {
      stale: { text: "x", updatedAt: NOW - DRAFT_MAX_AGE_MS - 1 },
      edge: { text: "x", updatedAt: NOW - DRAFT_MAX_AGE_MS },
    };
    expect(Object.keys(pruneDrafts(drafts, null, NOW))).toEqual(["edge"]);
  });

  it("keeps the 200 newest past the cap", () => {
    const drafts: PersistedDrafts = {};
    for (let i = 0; i < DRAFT_MAX_ENTRIES + 25; i += 1) {
      drafts[`s${i}`] = { text: "t", updatedAt: NOW - i * 1000 };
    }
    const pruned = pruneDrafts(drafts, null, NOW);
    expect(Object.keys(pruned)).toHaveLength(DRAFT_MAX_ENTRIES);
    expect(pruned["s0"]).toBeDefined();
    expect(pruned[`s${DRAFT_MAX_ENTRIES - 1}`]).toBeDefined();
    expect(pruned[`s${DRAFT_MAX_ENTRIES}`]).toBeUndefined();
  });
});

describe("sessionDraftKey", () => {
  it("uses the restored id for a session bound to an agent, else the session's own id", () => {
    expect(sessionDraftKey("s-lz9-1", "0123456789abcdef-tail")).toBe("s-0123456789ab");
    expect(sessionDraftKey("s-lz9-1", null)).toBe("s-lz9-1");
    expect(sessionDraftKey("s-lz9-1", undefined)).toBe("s-lz9-1");
  });
});

describe("createDraftPersistence", () => {
  let data: Map<string, string>;
  let clock: number;
  let texts: Record<string, string>;
  let keys: Record<string, string>;
  let onBadShape: ReturnType<typeof vi.fn>;

  const setup = () =>
    createDraftPersistence({
      storage: () => ({
        get: (key) => data.get(key) ?? null,
        set: (key, value) => void data.set(key, value),
      }),
      now: () => clock,
      readDraft: (id) => texts[id] ?? "",
      keyOf: (id) => keys[id] ?? id,
      onBadShape,
    });

  const stored = (): unknown => JSON.parse(data.get(DRAFTS_STORAGE_KEY) ?? "null");

  beforeEach(() => {
    vi.useFakeTimers();
    data = new Map();
    clock = NOW;
    texts = {};
    keys = {};
    onBadShape = vi.fn();
  });

  afterEach(() => vi.useRealTimers());

  it("seeds from storage, pruned", () => {
    data.set(
      DRAFTS_STORAGE_KEY,
      serializeDrafts({
        a: { text: "keep", updatedAt: NOW },
        old: { text: "old", updatedAt: NOW - DRAFT_MAX_AGE_MS - 1 },
        blank: { text: "  ", updatedAt: NOW },
      }),
    );
    expect(setup().load()).toEqual({ a: "keep" });
    expect(onBadShape).not.toHaveBeenCalled();
  });

  it("reports a bad shape once and starts empty; the next save overwrites it", () => {
    data.set(DRAFTS_STORAGE_KEY, "{broken");
    const persistence = setup();
    expect(persistence.load()).toEqual({});
    persistence.load();
    expect(onBadShape).toHaveBeenCalledTimes(1);

    texts["a"] = "fresh";
    persistence.touch("a");
    persistence.flush();
    expect(stored()).toEqual({ version: 1, drafts: { a: { text: "fresh", updatedAt: NOW } } });
  });

  it("collapses a burst of edits into one write after the debounce", () => {
    const set = vi.fn((key: string, value: string) => void data.set(key, value));
    const persistence = createDraftPersistence({
      storage: () => ({ get: () => null, set }),
      now: () => clock,
      readDraft: (id) => texts[id] ?? "",
      keyOf: (id) => id,
      onBadShape,
    });
    for (const text of ["h", "he", "hel"]) {
      texts["a"] = text;
      persistence.touch("a");
      vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS - 1);
    }
    expect(set).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(set).toHaveBeenCalledTimes(1);
    expect(JSON.parse(set.mock.calls[0]![1])).toEqual({
      version: 1,
      drafts: { a: { text: "hel", updatedAt: NOW } },
    });
  });

  it("flush writes at once and cancels the pending debounce; a clean flush writes nothing", () => {
    const persistence = setup();
    texts["a"] = "typed";
    persistence.touch("a");
    persistence.flush();
    expect(stored()).toEqual({ version: 1, drafts: { a: { text: "typed", updatedAt: NOW } } });

    data.delete(DRAFTS_STORAGE_KEY);
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS * 2);
    persistence.flush();
    expect(data.has(DRAFTS_STORAGE_KEY)).toBe(false);
  });

  it("removes the stored entry when the draft is cleared, and keeps untouched ones", () => {
    data.set(
      DRAFTS_STORAGE_KEY,
      serializeDrafts({
        a: { text: "one", updatedAt: NOW },
        b: { text: "two", updatedAt: NOW },
      }),
    );
    const persistence = setup();
    persistence.load();
    texts["a"] = "";
    persistence.touch("a");
    persistence.flush();
    expect(stored()).toEqual({ version: 1, drafts: { b: { text: "two", updatedAt: NOW } } });
  });

  it("stores a session bound to an agent under its restored key", () => {
    const persistence = setup();
    keys["s-local-1"] = "s-abcdefghijkl";
    texts["s-local-1"] = "draft";
    persistence.touch("s-local-1");
    persistence.flush();
    expect(stored()).toEqual({
      version: 1,
      drafts: { "s-abcdefghijkl": { text: "draft", updatedAt: NOW } },
    });
  });

  it("forget drops the stored draft and any unwritten edit", () => {
    data.set(DRAFTS_STORAGE_KEY, serializeDrafts({ a: { text: "one", updatedAt: NOW } }));
    const persistence = setup();
    persistence.load();
    texts["b"] = "pending";
    persistence.touch("b");
    persistence.forget("a", "a");
    persistence.forget("b", "b");
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(stored()).toEqual({ version: 1, drafts: {} });
  });

  it("pruneToLive drops drafts of sessions that are gone, and writes", () => {
    data.set(
      DRAFTS_STORAGE_KEY,
      serializeDrafts({
        live: { text: "keep", updatedAt: NOW },
        dead: { text: "drop", updatedAt: NOW },
      }),
    );
    const persistence = setup();
    persistence.load();
    persistence.pruneToLive(new Set(["live"]));
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(stored()).toEqual({ version: 1, drafts: { live: { text: "keep", updatedAt: NOW } } });
  });

  it("pruneToLive writes nothing when every draft is live", () => {
    data.set(DRAFTS_STORAGE_KEY, serializeDrafts({ a: { text: "x", updatedAt: NOW } }));
    const persistence = setup();
    persistence.load();
    data.delete(DRAFTS_STORAGE_KEY);
    persistence.pruneToLive(new Set(["a"]));
    vi.advanceTimersByTime(DRAFT_WRITE_DEBOUNCE_MS);
    expect(data.has(DRAFTS_STORAGE_KEY)).toBe(false);
  });
});
