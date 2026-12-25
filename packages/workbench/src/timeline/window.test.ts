import { describe, expect, it } from "vitest";
import type { AgentStreamEvent } from "@av-pi-studio/protocol";
import { addOptimisticUserMessage, EMPTY_TIMELINE, replayEvents } from "./reducer.js";
import type { TimelineRow } from "./row-model.js";
import { flattenTimelineItems } from "../lib/protocol/events.js";
import {
  applyLive,
  EMPTY_WINDOW,
  fromSnapshot,
  isPendingUserRow,
  prependPage,
  type OlderPage,
  type TimelineWindow,
  type WindowSnapshot,
} from "./window.js";

// ---------------------------------------------------------------------------
// A model of the daemon's timeline store: the same rules as
// `packages/server/src/agent/timeline-store.ts` (chunk merging, projection, paging), so that the
// pages this test cuts are the pages the daemon cuts.
// ---------------------------------------------------------------------------

interface SourceRow {
  seq: number;
  seqEnd: number;
  event: AgentStreamEvent;
}

type Item =
  | { kind: "other"; sourceSeq: number; timestamp: string; event: AgentStreamEvent }
  | {
      kind: "assistant" | "tool_call";
      sourceSeqStart: number;
      sourceSeqEnd: number;
      timestamp: string;
      events: AgentStreamEvent[];
      callId?: string;
    };

const stamp = (seq: number): string => new Date(1_700_000_000_000 + seq * 1000).toISOString();

function mergeChunk(prev: AgentStreamEvent, next: AgentStreamEvent): AgentStreamEvent | undefined {
  if (prev.kind === "assistant_message" && next.kind === "assistant_message") {
    if (prev.final === true || prev.messageId !== next.messageId) return undefined;
    const merged = { ...prev, text: (prev.text ?? "") + (next.text ?? "") };
    if (next.final !== undefined) merged.final = next.final;
    return merged;
  }
  if (prev.kind === "reasoning" && next.kind === "reasoning") {
    if (prev.final === true) return undefined;
    const merged = { ...prev, text: (prev.text ?? "") + (next.text ?? "") };
    if (next.final !== undefined) merged.final = next.final;
    return merged;
  }
  return undefined;
}

class StoreModel {
  readonly rows: SourceRow[] = [];
  private nextSeq = 0;

  append(event: AgentStreamEvent): number {
    const seq = this.nextSeq++;
    const last = this.rows.at(-1);
    const merged = last ? mergeChunk(last.event, event) : undefined;
    if (last && merged) {
      last.event = merged;
      last.seqEnd = seq;
    } else {
      this.rows.push({ seq, seqEnd: seq, event });
    }
    return seq;
  }

  lastSeq(): number | null {
    return this.rows.at(-1)?.seqEnd ?? null;
  }

  /** The newest `limit` items, or the `limit` items before `cursor`: `page` with direction "before". */
  pageBefore(limit: number, cursor?: number) {
    const rows =
      cursor === undefined
        ? this.rows
        : this.rows.slice(
            0,
            this.rows.findIndex((r) => r.seq >= cursor) === -1
              ? this.rows.length
              : this.rows.findIndex((r) => r.seq >= cursor),
          );
    const items = project(rows).slice(-limit);
    const first = items[0];
    const last = items.at(-1);
    if (!first || !last) {
      return { items, seqStart: this.nextSeq, seqEnd: 0, hasOlder: false };
    }
    const seqStart = first.kind === "other" ? first.sourceSeq : first.sourceSeqStart;
    const seqEnd = last.kind === "other" ? last.sourceSeq : last.sourceSeqEnd;
    return { items, seqStart, seqEnd, hasOlder: (this.rows[0] as SourceRow).seq < seqStart };
  }
}

function family(e: AgentStreamEvent): "tool_call" | "assistant" | "other" {
  if (e.kind === "tool_call") return "tool_call";
  return e.kind === "assistant_message" || e.kind === "reasoning" ? "assistant" : "other";
}

function project(rows: SourceRow[]): Item[] {
  const items: Item[] = [];
  let i = 0;
  while (i < rows.length) {
    const row = rows[i] as SourceRow;
    const kind = family(row.event);
    if (kind === "tool_call") {
      const callId = row.event.kind === "tool_call" ? row.event.callId : undefined;
      const group = [row.event];
      let j = i + 1;
      while (j < rows.length && family((rows[j] as SourceRow).event) === "tool_call") {
        const next = (rows[j] as SourceRow).event;
        const nextCallId = next.kind === "tool_call" ? next.callId : undefined;
        if (callId !== undefined && nextCallId !== undefined && nextCallId !== callId) break;
        group.push(next);
        j++;
      }
      items.push({
        kind: "tool_call",
        callId,
        sourceSeqStart: row.seq,
        sourceSeqEnd: (rows[j - 1] as SourceRow).seqEnd,
        timestamp: stamp(row.seq),
        events: group,
      });
      i = j;
    } else if (kind === "assistant") {
      const group = [row.event];
      let j = i + 1;
      while (j < rows.length && family((rows[j] as SourceRow).event) === "assistant") {
        group.push((rows[j] as SourceRow).event);
        j++;
      }
      items.push({
        kind: "assistant",
        sourceSeqStart: row.seq,
        sourceSeqEnd: (rows[j - 1] as SourceRow).seqEnd,
        timestamp: stamp(row.seq),
        events: group,
      });
      i = j;
    } else {
      items.push({
        kind: "other",
        sourceSeq: row.seq,
        timestamp: stamp(row.seq),
        event: row.event,
      });
      i++;
    }
  }
  return items;
}

function snapshotOf(store: StoreModel, limit: number, timelineId = "t1"): WindowSnapshot {
  const page = store.pageBefore(limit);
  return {
    timelineId,
    items: page.items,
    seqStart: page.seqStart,
    seqEnd: store.lastSeq(),
    hasOlder: page.hasOlder,
  };
}

function olderPageOf(
  store: StoreModel,
  limit: number,
  before: number,
  timelineId = "t1",
): OlderPage {
  const page = store.pageBefore(limit, before);
  return { timelineId, ...page };
}

// ---------------------------------------------------------------------------
// Comparison: rows without the ids the reducer mints and without timestamps. A row built from a
// live frame is stamped with that frame's time, one from a replayed group with the group's first
// row's; the two agree for everything but the second row of a reasoning-then-answer group, which
// is how `flattenTimelineItems` has always stamped it. Timestamps get their own tests below.
// ---------------------------------------------------------------------------

function shape(rows: readonly TimelineRow[]): unknown[] {
  return rows.map((row) => {
    const { id: _id, timestamp: _timestamp, ...rest } = row;
    return rest;
  });
}

function shapeOf(state: {
  rows: readonly TimelineRow[];
  streamingAssistantIndex: number | null;
  streamingReasoningIndex: number | null;
  toolIndexByCallId: Record<string, number>;
}): unknown {
  return {
    rows: shape(state.rows),
    streamingAssistantIndex: state.streamingAssistantIndex,
    streamingReasoningIndex: state.streamingReasoningIndex,
    toolIndexByCallId: state.toolIndexByCallId,
  };
}

// ---------------------------------------------------------------------------
// Event generation: conversations as the daemon records them.
// ---------------------------------------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function generateEvents(seed: number): AgentStreamEvent[] {
  const rand = mulberry32(seed);
  const int = (n: number): number => Math.floor(rand() * n);
  const chance = (p: number): boolean => rand() < p;
  const events: AgentStreamEvent[] = [];
  let ids = 0;
  const nextId = (prefix: string): string => `${prefix}${++ids}`;

  /** Whether the block was closed (a `final` chunk or marker). */
  const textBlock = (kind: "assistant_message" | "reasoning"): boolean => {
    const messageId = nextId("m");
    const chunks = 1 + int(3);
    for (let i = 0; i < chunks; i++) {
      const text = `${kind[0]}${ids}.${i} `;
      events.push(kind === "assistant_message" ? { kind, messageId, text } : { kind, text });
    }
    // A standalone close marker, or the last chunk carrying `final`, or (rarely) a block that
    // only a following tool call or the turn end closes.
    const close = int(6);
    if (close < 3) {
      events.push(
        kind === "assistant_message" ? { kind, messageId, final: true } : { kind, final: true },
      );
    } else if (close < 5) {
      const last = events.pop() as AgentStreamEvent;
      events.push({ ...last, final: true } as AgentStreamEvent);
    }
    return close < 5;
  };

  const turns = 2 + int(5);
  for (let t = 0; t < turns; t++) {
    events.push({ kind: "user_message", messageId: nextId("u"), text: `question ${t}` });
    events.push({ kind: "turn_started" });
    const open: string[] = [];
    const steps = 1 + int(6);
    // A block nothing closed is only ever followed by a tool call or the turn's end.
    let unclosed = false;
    for (let s = 0; s < steps; s++) {
      const roll = unclosed ? 4 + int(4) : int(10);
      unclosed = false;
      if (roll < 3) {
        unclosed = !textBlock("assistant_message");
      } else if (roll < 4) {
        textBlock("reasoning");
        unclosed = !textBlock("assistant_message");
      } else if (roll < 8) {
        const callId = nextId("c");
        events.push({
          kind: "tool_call",
          callId,
          tool: { kind: "shell", command: `cmd ${callId}` },
          status: "running",
        });
        open.push(callId);
        if (chance(0.5)) {
          // End a call now (maybe not the one just started: calls run in parallel).
          const ended = open.splice(chance(0.5) ? open.length - 1 : 0, 1)[0] as string;
          events.push({
            kind: "tool_call",
            callId: ended,
            tool: { kind: "shell", output: `out ${ended}` },
            status: chance(0.8) ? "completed" : "error",
          });
        }
      } else if (roll < 9) {
        const compactionId = nextId("k");
        events.push({ kind: "compaction", compactionId, phase: "started", reason: "manual" });
        if (chance(0.7)) {
          events.push({
            kind: "compaction",
            compactionId,
            phase: "completed",
            tokensBefore: 10,
            summary: "s",
          });
        }
      } else {
        events.push({ kind: "error", message: `oops ${ids}` });
      }
    }
    // Calls still open end with the turn: completed turns finished them; a failed or canceled
    // one leaves them running.
    const end = int(6);
    if (end < 4) {
      for (const callId of open.splice(0)) {
        events.push({
          kind: "tool_call",
          callId,
          tool: { kind: "shell", output: "late" },
          status: "completed",
        });
      }
      events.push({ kind: "turn_completed" });
    } else if (end < 5) {
      events.push({ kind: "turn_failed", error: "boom" });
    } else {
      events.push({ kind: "turn_canceled" });
    }
  }
  // A conversation recorded so far, cut anywhere: the newest turn may still be running.
  return events.slice(0, events.length - int(8));
}

function wholeRangeReplay(store: StoreModel, fromSeq: number) {
  const rows = store.rows.filter((r) => r.seqEnd >= fromSeq);
  return replayEvents(flattenTimelineItems(project(rows)));
}

// ---------------------------------------------------------------------------

describe("timeline window: prepending a page equals replaying the whole range", () => {
  it("holds with the window's tail taken at every position, over generated conversations", () => {
    let boundaries = 0;
    let splitTools = 0;
    let splitCompactions = 0;
    for (let seed = 0; seed < 50; seed++) {
      const events = generateEvents(seed);
      const store = new StoreModel();
      events.forEach((e) => store.append(e));
      const total = project(store.rows).length;

      for (let tail = 1; tail <= total; tail++) {
        for (const pageSize of [1, 2, 5]) {
          let window = fromSnapshot(snapshotOf(store, tail));
          while (window.hasOlder) {
            const before = window.seqStart;
            const page = olderPageOf(store, pageSize, before);
            const held = new Set(window.rows.flatMap((r) => (r.kind === "tool" ? [r.callId] : [])));
            const heldCompactions = new Set(
              window.rows.flatMap((r) => (r.kind === "compaction" ? [r.compactionId] : [])),
            );
            for (const { event } of flattenTimelineItems(page.items)) {
              if (event.kind === "tool_call" && event.callId && held.has(event.callId))
                splitTools++;
              if (event.kind === "compaction" && heldCompactions.has(event.compactionId)) {
                splitCompactions++;
              }
            }
            const result = prependPage(window, page, before);
            expect(result.stale).toBe(false);
            window = result.window;
            boundaries++;
            const expected = wholeRangeReplay(store, window.seqStart);
            expect(shapeOf(window)).toEqual(shapeOf(expected));
          }
          expect(window.seqStart).toBe(0);
          expect(shapeOf(window)).toEqual(shapeOf(wholeRangeReplay(store, 0)));
        }
      }
    }
    expect(boundaries).toBeGreaterThan(1000);
    // The generated conversations do cut tool calls and compactions in two.
    expect(splitTools).toBeGreaterThan(100);
    expect(splitCompactions).toBeGreaterThan(20);
  });

  it("holds when events arrive live after the snapshot, whatever the snapshot's position", () => {
    for (let seed = 200; seed < 260; seed++) {
      const events = generateEvents(seed);
      for (let known = 0; known <= events.length; known++) {
        for (const limit of [1, 3]) {
          const store = new StoreModel();
          events.slice(0, known).forEach((e) => store.append(e));
          let window = fromSnapshot(snapshotOf(store, limit));
          for (const event of events.slice(known)) {
            const seq = store.append(event);
            window = applyLive(window, event, { seq, timestamp: stamp(seq) });
          }
          while (window.hasOlder) {
            const before = window.seqStart;
            window = prependPage(window, olderPageOf(store, 2, before), before).window;
          }
          expect(shapeOf(window)).toEqual(shapeOf(wholeRangeReplay(store, 0)));
          expect(window.seqEnd).toBe(store.lastSeq());
        }
      }
    }
  });
});

const shellStart = (callId: string, command: string): AgentStreamEvent => ({
  kind: "tool_call",
  callId,
  tool: { kind: "shell", command },
  status: "running",
});
const shellEnd = (callId: string, output: string): AgentStreamEvent => ({
  kind: "tool_call",
  callId,
  tool: { kind: "shell", output },
  status: "completed",
});

function storeOf(events: AgentStreamEvent[]): StoreModel {
  const store = new StoreModel();
  events.forEach((e) => store.append(e));
  return store;
}

describe("timeline window: what spans the boundary", () => {
  it("shows a tool call started in the page and finished in the window as one card at the start's place", () => {
    const store = storeOf([
      { kind: "user_message", messageId: "u1", text: "go" },
      shellStart("c1", "npm test"),
      shellStart("c2", "ls"),
      shellEnd("c2", "files"),
      shellEnd("c1", "green"),
      { kind: "turn_completed" },
    ]);
    // The window starts at c1's end; c1's start is above it.
    let window = fromSnapshot(snapshotOf(store, 2));
    expect(window.rows.map((r) => r.kind)).toEqual(["tool"]);
    const before = window.seqStart;
    window = prependPage(window, olderPageOf(store, 10, before), before).window;
    const tools = window.rows.flatMap((r) => (r.kind === "tool" ? [r] : []));
    expect(tools.map((t) => t.callId)).toEqual(["c1", "c2"]);
    expect(tools[0]?.tool).toEqual({ kind: "shell", command: "npm test", output: "green" });
    expect(tools[0]?.status).toBe("completed");
    expect(tools[0]?.timestamp).toBe(stamp(1));
    expect(window.toolIndexByCallId).toEqual({ c1: 1, c2: 2 });
  });

  it("keeps a nested child's parentCallId when its start is in the page and its end in the window", () => {
    const store = storeOf([
      { kind: "user_message", messageId: "u1", text: "go" },
      {
        kind: "tool_call",
        callId: "c1/1",
        parentCallId: "c1",
        tool: { kind: "tool", name: "mcp__srv__echo" },
        status: "running",
      },
      {
        kind: "tool_call",
        callId: "c1/1",
        tool: { kind: "tool", name: "mcp__srv__echo", output: "hi" },
        status: "completed",
      },
      { kind: "turn_completed" },
    ]);
    let window = fromSnapshot(snapshotOf(store, 2));
    const before = window.seqStart;
    window = prependPage(window, olderPageOf(store, 10, before), before).window;
    expect(window.rows.find((r) => r.kind === "tool")).toMatchObject({
      callId: "c1/1",
      parentCallId: "c1",
      status: "completed",
    });
  });

  it("finalizes an assistant row left streaming at the end of the page", () => {
    const store = storeOf([
      { kind: "user_message", messageId: "u1", text: "q" },
      { kind: "assistant_message", messageId: "m1", text: "partial" },
      { kind: "turn_completed" },
    ]);
    let window = fromSnapshot(snapshotOf(store, 1));
    const before = window.seqStart;
    window = prependPage(window, olderPageOf(store, 10, before), before).window;
    const assistant = window.rows.find((r) => r.kind === "assistant");
    expect(assistant).toMatchObject({ text: "partial", streaming: false });
    expect(window.streamingAssistantIndex).toBeNull();
  });

  it("closes a call still running above the window with the window's failed turn", () => {
    const store = storeOf([
      { kind: "user_message", messageId: "u1", text: "q" },
      shellStart("c1", "sleep 99"),
      { kind: "turn_failed", error: "boom" },
    ]);
    let window = fromSnapshot(snapshotOf(store, 1));
    const before = window.seqStart;
    window = prependPage(window, olderPageOf(store, 10, before), before).window;
    expect(window.rows.find((r) => r.kind === "tool")).toMatchObject({
      status: "error",
      statusText: "error",
    });
  });

  it("cancels a compaction started above the window when a turn ended in it", () => {
    const store = storeOf([
      { kind: "compaction", compactionId: "k1", phase: "started", reason: "manual" },
      { kind: "turn_completed" },
    ]);
    let window = fromSnapshot(snapshotOf(store, 1));
    const before = window.seqStart;
    window = prependPage(window, olderPageOf(store, 10, before), before).window;
    expect(window.rows[0]).toMatchObject({ kind: "compaction", phase: "canceled" });
  });

  it("keeps the identity of the rows the window already held", () => {
    const store = storeOf([
      { kind: "user_message", messageId: "u1", text: "one" },
      { kind: "assistant_message", messageId: "m1", text: "a", final: true },
      { kind: "user_message", messageId: "u2", text: "two" },
    ]);
    const start = fromSnapshot(snapshotOf(store, 1));
    const before = start.seqStart;
    const grown = prependPage(start, olderPageOf(store, 10, before), before).window;
    expect(grown.rows.at(-1)).toBe(start.rows[0]);
    expect(grown.rows.map((r) => r.kind)).toEqual(["user", "assistant", "user"]);
  });
});

describe("timeline window: stale pages", () => {
  const store = storeOf([
    { kind: "user_message", messageId: "u1", text: "one" },
    { kind: "user_message", messageId: "u2", text: "two" },
  ]);

  it("drops a page of another timeline and leaves the window as it was", () => {
    const window = fromSnapshot(snapshotOf(store, 1));
    const before = window.seqStart;
    const result = prependPage(window, olderPageOf(store, 10, before, "other"), before);
    expect(result).toEqual({ window, stale: true });
    expect(result.window).toBe(window);
  });

  it("drops a page requested for a window that has since moved", () => {
    const window = fromSnapshot(snapshotOf(store, 1));
    const result = prependPage(
      window,
      olderPageOf(store, 10, window.seqStart),
      window.seqStart - 1,
    );
    expect(result.stale).toBe(true);
  });

  it("drops a page for a window that holds no snapshot", () => {
    expect(prependPage(EMPTY_WINDOW, olderPageOf(store, 10, 0), 0).stale).toBe(true);
  });
});

const user = (id: string, text: string): AgentStreamEvent => ({
  kind: "user_message",
  messageId: id,
  text,
});

function withPending(text: string, clientMessageId: string): TimelineWindow {
  const state = addOptimisticUserMessage(EMPTY_TIMELINE, clientMessageId, text);
  return { ...EMPTY_WINDOW, ...state };
}

const assistant = (text: string): AgentStreamEvent => ({
  kind: "assistant_message",
  messageId: "m",
  text,
});

describe("timeline window: snapshot and optimistic rows", () => {
  it("keeps a pending row the snapshot does not hold, after the snapshot's rows", () => {
    const store = storeOf([user("u1", "old")]);
    const pending = withPending("new", "c-new").rows.filter(isPendingUserRow);
    const window = fromSnapshot(snapshotOf(store, 10), pending);
    expect(
      window.rows.map((r) => (r.kind === "user" ? [r.text, r.pending ?? false] : null)),
    ).toEqual([
      ["old", false],
      ["new", true],
    ]);
  });

  it("replaces a pending row by the snapshot's confirmed one, so the message appears once", () => {
    const store = storeOf([user("c-new", "new")]);
    const pending = withPending("new", "c-new").rows.filter(isPendingUserRow);
    const window = fromSnapshot(snapshotOf(store, 10), pending);
    expect(window.rows).toHaveLength(1);
    expect(window.rows[0]).toMatchObject({ kind: "user", text: "new", clientMessageId: "c-new" });
    expect(isPendingUserRow(window.rows[0] as TimelineRow)).toBe(false);
  });

  it("confirms a kept pending row when its user_message arrives live", () => {
    const store = storeOf([user("u1", "old")]);
    const pending = withPending("new", "c-new").rows.filter(isPendingUserRow);
    let window = fromSnapshot(snapshotOf(store, 10), pending);
    const seq = store.append(user("c-new", "new"));
    window = applyLive(window, user("c-new", "new"), { seq, timestamp: stamp(seq) });
    expect(window.rows).toHaveLength(2);
    expect(window.rows[1]).toMatchObject({ text: "new", pending: false });
  });

  it("makes a loaded window of the snapshot's position and flags", () => {
    const store = storeOf([user("u1", "a"), user("u2", "b"), user("u3", "c")]);
    const window = fromSnapshot(snapshotOf(store, 2, "tl"));
    expect(window).toMatchObject({
      loaded: true,
      timelineId: "tl",
      seqStart: 1,
      seqEnd: 2,
      hasOlder: true,
    });
    const empty = fromSnapshot(snapshotOf(new StoreModel(), 10, "tl"));
    expect(empty).toMatchObject({ loaded: true, seqEnd: null, hasOlder: false });
    expect(empty.rows).toEqual([]);
  });
});

describe("timeline window: live events", () => {
  it("drops an event the window holds and advances seqEnd for a newer one", () => {
    const store = storeOf([{ kind: "user_message", messageId: "u1", text: "q" }]);
    const base = fromSnapshot(snapshotOf(store, 10));
    expect(base.seqEnd).toBe(0);

    expect(applyLive(base, assistant("x"), { seq: 0 })).toBe(base);

    const one = applyLive(base, assistant("a"), { seq: 1 });
    expect(one.seqEnd).toBe(1);
    expect(one.rows).toHaveLength(2);
    expect(applyLive(one, assistant("a"), { seq: 1 })).toBe(one);
    expect(applyLive(one, assistant("b"), { seq: 3 }).seqEnd).toBe(3);
  });

  it("applies an event without seq and leaves seqEnd alone", () => {
    const store = storeOf([{ kind: "user_message", messageId: "u1", text: "q" }]);
    const base = fromSnapshot(snapshotOf(store, 10));
    const running = applyLive(base, shellStart("c1", "npm test"), { seq: 1 });
    const partial = applyLive(
      running,
      {
        kind: "tool_call",
        callId: "c1",
        tool: { kind: "shell", output: "..." },
        status: "running",
        partial: true,
      },
      {},
    );
    expect(partial.seqEnd).toBe(1);
    expect(partial.rows.find((r) => r.kind === "tool")).toMatchObject({
      tool: { kind: "shell", command: "npm test", output: "..." },
    });
  });

  it("takes the first row of an empty window", () => {
    const empty = fromSnapshot(snapshotOf(new StoreModel(), 10));
    const next = applyLive(empty, { kind: "user_message", messageId: "u1", text: "q" }, { seq: 0 });
    expect(next).toMatchObject({ seqEnd: 0, seqStart: 0 });
    expect(next.rows).toHaveLength(1);
  });
});
