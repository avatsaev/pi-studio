import { describe, expect, it } from "vitest";
import {
  closeStack,
  customStackKey,
  isOneLineText,
  isStackOpen,
  openStack,
  sharedPrefix,
  sharesMinute,
  STACK_PAGE,
  stackCustomRows,
  stackWindowStart,
  type CustomStackItem,
} from "./custom-stacks.js";
import type { CustomRow, TimelineRow } from "./row-model.js";

type Item =
  | { kind: "row"; row: TimelineRow }
  | { kind: "ask"; id: string }
  | { kind: "ask-more"; count: number }
  | { kind: "notice"; id: string };

function custom(
  id: string,
  customType: string,
  text = id,
  extra: Partial<CustomRow> = {},
): CustomRow {
  return { kind: "custom", id, customType, text, ...extra };
}

function row(r: TimelineRow): Item {
  return { kind: "row", row: r };
}

function assistant(id: string): Item {
  return row({ kind: "assistant", id, text: "hi", streaming: false } as TimelineRow);
}

function stackOf(item: Item | CustomStackItem): CustomRow[] {
  expect(item.kind).toBe("custom-stack");
  return (item as CustomStackItem).members;
}

const prose = (): boolean => true;

describe("stackCustomRows", () => {
  it("groups consecutive same-type custom rows in order", () => {
    const out = stackCustomRows<Item>([
      row(custom("a", "tick")),
      row(custom("b", "tick")),
      row(custom("c", "tick")),
    ]);
    expect(out).toHaveLength(1);
    expect(stackOf(out[0] as Item).map((m) => m.id)).toEqual(["a", "b", "c"]);
  });

  it("leaves a lone custom row as its original item", () => {
    const only = row(custom("a", "tick"));
    const out = stackCustomRows<Item>([only]);
    expect(out[0]).toBe(only);
  });

  it("ends a run at another row kind, another customType, a dialog card, an ask-more row and a notice", () => {
    const breakers: Item[] = [
      assistant("x"),
      row(custom("o", "other")),
      { kind: "ask", id: "q" },
      { kind: "ask-more", count: 2 },
      { kind: "notice", id: "n" },
    ];
    for (const breaker of breakers) {
      const out = stackCustomRows<Item>([
        row(custom("a", "tick")),
        breaker,
        row(custom("b", "tick")),
      ]);
      expect(out, breaker.kind).toHaveLength(3);
      expect(out[0]?.kind).toBe("row");
      expect(out[2]?.kind).toBe("row");
    }
  });

  it("makes a stack of each run of a different type next to each other", () => {
    const out = stackCustomRows<Item>([
      row(custom("a", "tick")),
      row(custom("b", "tick")),
      row(custom("c", "other")),
      row(custom("d", "other")),
    ]);
    expect(out.map((item) => item.kind)).toEqual(["custom-stack", "custom-stack"]);
    expect(stackOf(out[1] as Item).map((m) => m.id)).toEqual(["c", "d"]);
  });

  it("keys a stack by its first member, stable while members join at the end", () => {
    const [before] = stackCustomRows<Item>([row(custom("a", "t")), row(custom("b", "t"))]);
    const [after] = stackCustomRows<Item>([
      row(custom("a", "t")),
      row(custom("b", "t")),
      row(custom("c", "t")),
    ]);
    expect(customStackKey(before as CustomStackItem)).toBe("a");
    expect(customStackKey(after as CustomStackItem)).toBe("a");
  });

  it("re-keys a stack that grows upward (an older page), changing only its first member", () => {
    const [grown] = stackCustomRows<Item>([
      row(custom("z", "t")),
      row(custom("a", "t")),
      row(custom("b", "t")),
    ]);
    expect(customStackKey(grown as CustomStackItem)).toBe("z");
  });
});

describe("stack open state, keyed by member", () => {
  const members = [custom("a", "t"), custom("b", "t")];

  it("is closed with nothing marked and open when any member is marked", () => {
    expect(isStackOpen(new Set(), members)).toBe(false);
    expect(isStackOpen(new Set(["b"]), members)).toBe(true);
    expect(isStackOpen(new Set(["elsewhere"]), members)).toBe(false);
  });

  it("opens by marking every current member and keeps other marks", () => {
    const open = openStack(new Set(["other"]), members);
    expect([...open].toSorted()).toEqual(["a", "b", "other"]);
  });

  it("closes by clearing every current member, even a single stale mark", () => {
    const open = closeStack(new Set(["a", "other"]), members);
    expect([...open]).toEqual(["other"]);
    expect(isStackOpen(open, members)).toBe(false);
  });

  it("a member that joins later neither opens nor closes the stack", () => {
    const closed = new Set<string>();
    expect(isStackOpen(closed, [...members, custom("c", "t")])).toBe(false);
    const open = openStack(new Set(), members);
    expect(isStackOpen(open, [...members, custom("c", "t")])).toBe(true);
    // the joiner is unmarked; closing the grown stack clears the old marks too
    const closedAgain = closeStack(open, [...members, custom("c", "t")]);
    expect(isStackOpen(closedAgain, members)).toBe(false);
  });

  it("survives growth at the start: the new first member is unmarked, the old ones still open it", () => {
    const open = openStack(new Set(), members);
    expect(isStackOpen(open, [custom("z", "t"), ...members])).toBe(true);
  });

  it("returns the same set when nothing changes", () => {
    const open = new Set(["a", "b"]);
    expect(openStack(open, members)).toBe(open);
    const closed = new Set<string>();
    expect(closeStack(closed, members)).toBe(closed);
  });
});

describe("isOneLineText", () => {
  it("accepts one short paragraph", () => {
    expect(isOneLineText(custom("a", "t", "tick 1"))).toBe(true);
  });

  it("rejects a newline, over 200 characters, images and empty text", () => {
    expect(isOneLineText(custom("a", "t", "a\nb"))).toBe(false);
    expect(isOneLineText(custom("a", "t", "x".repeat(201)))).toBe(false);
    expect(isOneLineText(custom("a", "t", "x".repeat(200)))).toBe(true);
    expect(isOneLineText(custom("a", "t", "pic", { images: [{ mimeType: "image/png" }] }))).toBe(
      false,
    );
    expect(isOneLineText(custom("a", "t", ""))).toBe(false);
  });
});

function prefixOf(texts: string[], isProse: (text: string) => boolean = prose) {
  return sharedPrefix(
    texts.map((text, i) => custom(String(i), "t", text)),
    isProse,
  );
}

describe("sharedPrefix", () => {
  it("cuts the spec's example at the colon: header 'Probe stream', remainders after it", () => {
    expect(
      prefixOf([
        "Probe stream: tick 1",
        "Probe stream: tick 2",
        "Probe stream: tick 3",
        "Probe stream: tick 4",
        "Probe stream: done",
      ]),
    ).toEqual({
      header: "Probe stream",
      remainders: ["tick 1", "tick 2", "tick 3", "tick 4", "done"],
    });
  });

  it("finds no prefix for 'tick 6' and 'tick 7' (the header 'tick' is under 8 characters)", () => {
    expect(prefixOf(["tick 6", "tick 7"])).toBeUndefined();
  });

  it("cuts at the last whitespace, never inside a word", () => {
    // The common prefix is "Build finished in 4" but the cut is before "4".
    expect(prefixOf(["Build finished in 41s", "Build finished in 42s"])).toEqual({
      header: "Build finished in",
      remainders: ["41s", "42s"],
    });
  });

  it("keeps a shared last word in the header when every member agrees on it", () => {
    expect(prefixOf(["Probe stream: tick 1", "Probe stream: tick 2"])).toEqual({
      header: "Probe stream: tick",
      remainders: ["1", "2"],
    });
  });

  it("has no prefix when the common text has no whitespace", () => {
    expect(prefixOf(["downloaded-1", "downloaded-2"])).toBeUndefined();
  });

  it.each([
    ["Probe stream - tick 1", "Probe stream - done"],
    ["Probe stream — tick 1", "Probe stream — done"],
    ["Probe stream · tick 1", "Probe stream · done"],
    ["Probe stream | tick 1", "Probe stream | done"],
    ["Probe stream, tick 1", "Probe stream, done"],
  ])("strips separators around the header and remainder: %s", (a, b) => {
    expect(prefixOf([a, b])).toEqual({ header: "Probe stream", remainders: ["tick 1", "done"] });
  });

  it("requires a header of at least 8 characters", () => {
    expect(prefixOf(["1234567: a", "1234567: b"])).toBeUndefined();
    expect(prefixOf(["12345678: a", "12345678: b"])).toEqual({
      header: "12345678",
      remainders: ["a", "b"],
    });
  });

  it("gives up when a remainder would be empty", () => {
    expect(prefixOf(["Probe stream: tick", "Probe stream:"])).toBeUndefined();
    expect(prefixOf(["Probe stream: tick", "Probe stream: tick"])).toEqual({
      header: "Probe stream",
      remainders: ["tick", "tick"],
    });
  });

  it("gives up on a header with unbalanced inline markup", () => {
    expect(prefixOf(["*Probe stream: tick 1", "*Probe stream: done"])).toBeUndefined();
    expect(prefixOf(["`Probe stream: tick 1", "`Probe stream: done"])).toBeUndefined();
    expect(prefixOf(["_Probe stream: tick 1", "_Probe stream: done"])).toBeUndefined();
    expect(prefixOf(["~Probe stream: tick 1", "~Probe stream: done"])).toBeUndefined();
    expect(prefixOf(["[Probe stream: tick 1", "[Probe stream: done"])).toBeUndefined();
  });

  it("accepts a header with balanced markup", () => {
    expect(prefixOf(["**Probe stream**: tick 1", "**Probe stream**: done"])).toEqual({
      header: "**Probe stream**",
      remainders: ["tick 1", "done"],
    });
    expect(prefixOf(["[Probe stream](x): tick 1", "[Probe stream](x): done"])?.header).toBe(
      "[Probe stream](x)",
    );
  });

  it("applies only when every member is one-line prose", () => {
    const texts = ["Probe stream: tick 1", "Probe stream: tick 2"];
    // a multi-line member
    expect(prefixOf([texts[0] as string, "Probe stream: tick 2\nmore"])).toBeUndefined();
    // an over-long member
    expect(prefixOf([texts[0] as string, `Probe stream: ${"x".repeat(200)}`])).toBeUndefined();
    // a member with images
    expect(
      sharedPrefix(
        [
          custom("a", "t", texts[0]),
          custom("b", "t", texts[1], { images: [{ mimeType: "image/png" }] }),
        ],
        prose,
      ),
    ).toBeUndefined();
    // a markup member
    expect(prefixOf(texts, (text) => text !== texts[1])).toBeUndefined();
  });

  it("finds no shared text with fewer than two members", () => {
    expect(prefixOf(["Probe stream: tick 1"])).toBeUndefined();
  });
});

describe("stack window", () => {
  it("renders the last 50 of 2 000 members and 50 more per step", () => {
    expect(stackWindowStart(2000, STACK_PAGE)).toBe(1950);
    expect(stackWindowStart(2000, STACK_PAGE * 2)).toBe(1900);
  });

  it("starts at the first member once everything fits", () => {
    expect(stackWindowStart(30, STACK_PAGE)).toBe(0);
    expect(stackWindowStart(0, STACK_PAGE)).toBe(0);
  });
});

/** A member stamped `mm:ss` past 10:00 local time on a fixed day. */
const at = (s: string): Pick<CustomRow, "timestamp"> => ({
  timestamp: new Date(2026, 11, 8, 10, Number(s.slice(0, 2)), Number(s.slice(3))).toISOString(),
});

describe("sharesMinute", () => {
  it("flags members whose minute label a neighbour shares", () => {
    const members = [at("01:05"), at("01:40"), at("03:00")];
    expect(sharesMinute(members, 0)).toBe(true);
    expect(sharesMinute(members, 1)).toBe(true);
    expect(sharesMinute(members, 2)).toBe(false);
  });

  it("is false without a timestamp", () => {
    expect(sharesMinute([{}, {}], 0)).toBe(false);
  });
});
