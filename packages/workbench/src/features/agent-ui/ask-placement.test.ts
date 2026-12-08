import { describe, expect, it } from "vitest";
import type { AgentUiPendingEntry, AgentUiResolvedEntry } from "@av-pi-studio/client";
import type { TimelineRow } from "../../timeline/row-model.js";
import type { AskEntry, AskLayoutItem } from "./ask-list.js";
import { mergeTimedLists, placeTimedItems, type TimedItem } from "./ask-placement.js";

function row(id: string, timestamp?: string): TimelineRow {
  return { kind: "system", id, text: id, ...(timestamp !== undefined ? { timestamp } : {}) };
}

function pendingCard(requestId: string, createdAt: number | string): AskLayoutItem {
  const entry = {
    requestId,
    agentId: "a1",
    method: "confirm",
    payload: {},
    createdAt,
    answerable: true,
  } satisfies AgentUiPendingEntry;
  return { kind: "card", item: { kind: "pending", entry } satisfies AskEntry, collapsed: false };
}

function resolvedCard(requestId: string, createdAt: number | string): AskLayoutItem {
  const entry = {
    requestId,
    agentId: "a1",
    method: "confirm",
    payload: {},
    createdAt,
    reason: "answered",
  } satisfies AgentUiResolvedEntry;
  return { kind: "card", item: { kind: "resolved", entry } satisfies AskEntry, collapsed: false };
}

function timedAsk(layoutItem: AskLayoutItem): TimedItem<string> {
  if (layoutItem.kind === "more") return { kind: "glued", value: `more:${layoutItem.count}` };
  return {
    kind: "timed",
    at: layoutItem.item.entry.createdAt,
    value: `a:${layoutItem.item.entry.requestId}`,
  };
}

function notice(id: string, at: number | string | undefined): TimedItem<string> {
  return { kind: "timed", at, value: `n:${id}` };
}

/** Flattens a placement into comparable tokens: `r:<id>` for rows, `a:<requestId>`, `more:<n>`,
 *  `n:<id>` for notices. */
function place(
  rows: readonly TimelineRow[],
  layout: readonly AskLayoutItem[],
  notices: readonly TimedItem<string>[] = [],
): string[] {
  return placeTimedItems(rows, mergeTimedLists(layout.map(timedAsk), notices), (r) => `r:${r.id}`);
}

const T = (n: number) => new Date(n).toISOString();

describe("placeTimedItems — the row-order invariant", () => {
  it("never permutes rows, whatever the card timestamps are", () => {
    const rows = [row("r1", T(500)), row("r2", T(100)), row("r3"), row("r4", T(300))];
    const layout = [pendingCard("q1", 50), resolvedCard("q2", 400), pendingCard("q3", 10_000)];

    const result = place(rows, layout);

    expect(result.filter((t) => t.startsWith("r:"))).toEqual(["r:r1", "r:r2", "r:r3", "r:r4"]);
  });

  it("returns rows untouched when there are no cards", () => {
    const rows = [row("r1", T(100)), row("r2", T(200))];
    expect(place(rows, [])).toEqual(["r:r1", "r:r2"]);
  });

  it("emits every card exactly once", () => {
    const rows = [row("r1", T(100)), row("r2", T(200))];
    const layout = [pendingCard("q1", 150), pendingCard("q2", 150), pendingCard("q3", 999)];
    const result = place(rows, layout);
    expect(result.filter((t) => t.startsWith("a:"))).toEqual(["a:q1", "a:q2", "a:q3"]);
  });
});

describe("placeTimedItems — chronological placement", () => {
  it("places a resolved card before rows that postdate it (the real-pi bug)", () => {
    // tool row starts, dialog is raised during the call, assistant replies after it resolves.
    const rows = [row("tool", T(1000)), row("assistant", T(3000))];
    const layout = [resolvedCard("ask", 2000)];

    expect(place(rows, layout)).toEqual(["r:tool", "a:ask", "r:assistant"]);
  });

  it("still appends a card that is newer than every row (the pre-fix common case)", () => {
    const rows = [row("r1", T(100)), row("r2", T(200))];
    expect(place(rows, [pendingCard("q1", 900)])).toEqual(["r:r1", "r:r2", "a:q1"]);
  });

  it("keeps multiple cards in layout order while interleaving", () => {
    const rows = [row("r1", T(100)), row("r2", T(500)), row("r3", T(900))];
    const layout = [resolvedCard("q1", 200), resolvedCard("q2", 600)];

    expect(place(rows, layout)).toEqual(["r:r1", "a:q1", "r:r2", "a:q2", "r:r3"]);
  });

  it("places a card older than every row at the very top", () => {
    const rows = [row("r1", T(500)), row("r2", T(600))];
    expect(place(rows, [resolvedCard("q1", 100)])).toEqual(["a:q1", "r:r1", "r:r2"]);
  });

  it("accepts epoch-ms and ISO createdAt identically", () => {
    const rows = [row("r1", T(1000)), row("r2", T(3000))];
    const asMs = place(rows, [resolvedCard("q", 2000)]);
    const asIso = place(rows, [resolvedCard("q", T(2000))]);
    expect(asMs).toEqual(["r:r1", "a:q", "r:r2"]);
    expect(asIso).toEqual(asMs);
  });
});

describe("placeTimedItems — ties and non-monotonic clocks", () => {
  it("puts the row first on an exact timestamp tie, deterministically", () => {
    const rows = [row("r1", T(1000)), row("r2", T(2000))];
    const result = place(rows, [resolvedCard("q", 1000)]);
    expect(result).toEqual(["r:r1", "a:q", "r:r2"]);
    // Stable across repeated evaluation — no dependence on sort implementation.
    expect(place(rows, [resolvedCard("q", 1000)])).toEqual(result);
  });

  it("non-monotonic row timestamps place purely on the prefix, never reordering rows", () => {
    // r2 is stamped from a skewed clock, earlier than r1 despite arriving later. The card (2000)
    // predates r1 (5000), so it belongs at the top — and the skewed r2 must not drag it downwards.
    const rows = [row("r1", T(5000)), row("r2", T(1000)), row("r3", T(6000))];

    expect(place(rows, [resolvedCard("q", 2000)])).toEqual(["a:q", "r:r1", "r:r2", "r:r3"]);
  });

  it("a later card never lands before an earlier one under a backwards clock", () => {
    const rows = [row("r1", T(9000)), row("r2", T(1000))];
    const layout = [resolvedCard("q1", 500), resolvedCard("q2", 2000)];

    const result = place(rows, layout);
    expect(result.indexOf("a:q1")).toBeLessThan(result.indexOf("a:q2"));
    expect(result.filter((t) => t.startsWith("r:"))).toEqual(["r:r1", "r:r2"]);
  });
});

describe("placeTimedItems — missing timestamps degrade to append", () => {
  it("appends every card when no row carries a timestamp", () => {
    const rows = [row("r1"), row("r2"), row("r3")];
    const layout = [resolvedCard("q1", 100), resolvedCard("q2", 200)];

    expect(place(rows, layout)).toEqual(["r:r1", "r:r2", "r:r3", "a:q1", "a:q2"]);
  });

  it("never places a card before an untimestamped row on that row's own account", () => {
    const rows = [row("r1", T(100)), row("untimed"), row("r3", T(9000))];
    expect(place(rows, [resolvedCard("q", 500)])).toEqual(["r:r1", "r:untimed", "a:q", "r:r3"]);
  });

  it("appends a card whose own createdAt is unparseable", () => {
    const rows = [row("r1", T(100)), row("r2", T(200))];
    expect(place(rows, [resolvedCard("q", "not-a-date")])).toEqual(["r:r1", "r:r2", "a:q"]);
  });
});

describe("placeTimedItems — the § 06 more marker", () => {
  it("keeps the marker immediately in front of the card it precedes", () => {
    const rows = [row("r1", T(100)), row("r2", T(9000))];
    const layout: AskLayoutItem[] = [
      pendingCard("q1", 200),
      { kind: "more", count: 2 },
      pendingCard("q2", 300),
    ];

    expect(place(rows, layout)).toEqual(["r:r1", "a:q1", "more:2", "a:q2", "r:r2"]);
  });

  it("does not let the marker strand rows behind it", () => {
    const rows = [row("r1", T(100))];
    const layout: AskLayoutItem[] = [{ kind: "more", count: 1 }, pendingCard("q1", 50)];

    // The marker emits first (it has no time of its own), then the card resolves the position.
    expect(place(rows, layout)).toEqual(["more:1", "a:q1", "r:r1"]);
  });
});

describe("placeTimedItems — notices among rows and asks", () => {
  it("places a notice by its time among the rows without moving them", () => {
    const rows = [row("r1", T(100)), row("r2", T(500)), row("r3", T(900))];
    expect(place(rows, [], [notice("n1", 300), notice("n2", 950)])).toEqual([
      "r:r1",
      "n:n1",
      "r:r2",
      "r:r3",
      "n:n2",
    ]);
  });

  it("interleaves notices and asks by time, asks first on a tie", () => {
    const rows = [row("r1", T(100)), row("r2", T(900))];
    const layout = [resolvedCard("q1", 300), resolvedCard("q2", 600)];
    const notices = [notice("n1", 300), notice("n2", 450), notice("n3", 700)];
    expect(place(rows, layout, notices)).toEqual([
      "r:r1",
      "a:q1",
      "n:n1",
      "n:n2",
      "a:q2",
      "n:n3",
      "r:r2",
    ]);
  });

  it("keeps the more marker in front of its card when notices interleave", () => {
    const rows = [row("r1", T(100))];
    const layout: AskLayoutItem[] = [{ kind: "more", count: 2 }, pendingCard("q1", 400)];
    expect(place(rows, layout, [notice("n1", 200), notice("n2", 500)])).toEqual([
      "r:r1",
      "n:n1",
      "more:2",
      "a:q1",
      "n:n2",
    ]);
  });

  it("appends a notice whose time is unusable, after every timed item", () => {
    const rows = [row("r1", T(100)), row("r2", T(200))];
    const layout = [pendingCard("q1", 150)];
    expect(place(rows, layout, [notice("bad", "not-a-date"), notice("none", undefined)])).toEqual([
      "r:r1",
      "a:q1",
      "r:r2",
      "n:bad",
      "n:none",
    ]);
  });

  it("never permutes rows, whatever the notice times are", () => {
    const rows = [row("r1", T(500)), row("r2", T(100)), row("r3"), row("r4", T(300))];
    const result = place(rows, [], [notice("n1", 50), notice("n2", 400), notice("n3", 10_000)]);
    expect(result.filter((t) => t.startsWith("r:"))).toEqual(["r:r1", "r:r2", "r:r3", "r:r4"]);
    expect(result.filter((t) => t.startsWith("n:"))).toEqual(["n:n1", "n:n2", "n:n3"]);
  });
});
