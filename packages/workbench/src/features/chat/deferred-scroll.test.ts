import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Virtualizer } from "@tanstack/react-virtual";
import { createDeferredScroll } from "./deferred-scroll.js";

/** Just enough of a scroll container: `scrollTo` moves `scrollTop` and fires `scroll` like a browser. */
class FakeScroller {
  scrollTop: number;
  scrollHeight = 20_000;
  clientHeight = 600;
  // The element doubles as its own document: pointer releases are listened for there.
  ownerDocument = this;
  writes: number[] = [];
  private listeners = new Map<string, Set<() => void>>();

  constructor(scrollTop: number) {
    this.scrollTop = scrollTop;
  }
  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)?.add(fn);
  }
  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  fire(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
  scrollTo({ top }: { top: number }): void {
    this.writes.push(top);
    this.scrollTop = top;
    this.fire("scroll");
  }
  /** A user scroll: input, then the browser moves and reports it. */
  userScroll(by: number): void {
    this.fire("wheel");
    this.scrollTop += by;
    this.fire("scroll");
  }
}

function setup(scrollTop: number) {
  const el = new FakeScroller(scrollTop);
  const inner = { style: { transform: "" } };
  const instance = { scrollElement: el } as unknown as Virtualizer<HTMLDivElement, Element>;
  const reports: Array<[number, boolean]> = [];
  const deferred = createDeferredScroll();
  deferred.setInner(inner as unknown as HTMLElement);
  const stop = deferred.observeElementOffset(instance, (offset, isScrolling) =>
    reports.push([offset, isScrolling]),
  );
  /** What the virtualizer does for a row above the view that got its real height. */
  const correct = (delta: number): void => {
    const last = reports.at(-1)?.[0] ?? el.scrollTop;
    deferred.scrollToFn(last, { adjustments: delta }, instance);
  };
  return { el, inner, reports, correct, stop };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createDeferredScroll", () => {
  it("holds a correction during a scroll and writes it once the scroll settles", () => {
    const { el, inner, reports, correct } = setup(8000);
    el.userScroll(-100);
    correct(40);

    expect(el.writes).toEqual([]);
    expect(inner.style.transform).toBe("translateY(-40px)");
    el.userScroll(-100);
    expect(reports.at(-1)).toEqual([7840, true]);

    vi.advanceTimersByTime(200);
    expect(el.writes).toEqual([7840]);
    expect(inner.style.transform).toBe("");
    expect(reports.at(-1)).toEqual([7840, false]);
  });

  it("writes a correction straight away when nobody is scrolling", () => {
    const { el, inner, correct } = setup(8000);
    vi.advanceTimersByTime(1000);
    correct(40);

    expect(el.writes).toEqual([8040]);
    expect(inner.style.transform).toBe("");
  });

  it("writes held corrections at once near the top, where they would show as empty space", () => {
    const { el, inner, correct } = setup(3000);
    el.userScroll(-100);
    correct(-500);
    expect(el.writes).toEqual([]);

    el.userScroll(-1300);
    expect(el.writes).toEqual([1100]);
    expect(inner.style.transform).toBe("");
  });

  it("stops listening when the virtualizer lets go", () => {
    const { el, reports, stop } = setup(8000);
    stop();
    el.userScroll(-100);
    expect(reports).toEqual([]);
  });
  it("does not treat a scroll nobody asked for as the reader's, so the tail stays followed", () => {
    const { el, inner, reports, correct } = setup(8000);
    // The browser clamped the scroll position under shrinking content: a scroll event, no input.
    el.scrollTop -= 50;
    el.fire("scroll");
    correct(40);

    expect(el.writes).toEqual([7990]);
    expect(inner.style.transform).toBe("");
    expect(reports.at(-1)?.[0]).toBe(7990);
  });

  it("tells the virtualizer the target of a write at once, even when the browser clamps it", () => {
    const { el, reports } = setup(8000);
    vi.advanceTimersByTime(1000);
    // A row was appended and the scroll height does not include it yet: the browser stops short.
    const instance = { scrollElement: el } as unknown as Virtualizer<HTMLDivElement, Element>;
    el.scrollTo = ({ top }: { top: number }): void => {
      el.writes.push(top);
      el.scrollTop = Math.min(top, 8010);
    };
    const deferred = createDeferredScroll();
    const seen: Array<[number, boolean]> = [];
    deferred.observeElementOffset(instance, (offset, isScrolling) =>
      seen.push([offset, isScrolling]),
    );
    deferred.scrollToFn(8100, {}, instance);

    expect(el.writes).toEqual([8100]);
    expect(el.scrollTop).toBe(8010);
    expect(seen).toEqual([[8100, false]]);
    expect(reports).toEqual([]);
  });

  it("keeps holding while a pointer is down, such as a scrollbar drag with no wheel input", () => {
    const { el, inner, correct } = setup(8000);
    el.fire("pointerdown");
    vi.advanceTimersByTime(2000);
    correct(40);
    vi.advanceTimersByTime(2000);
    expect(el.writes).toEqual([]);
    expect(inner.style.transform).toBe("translateY(-40px)");

    el.fire("pointerup");
    vi.advanceTimersByTime(400);
    expect(el.writes).toEqual([8040]);
    expect(inner.style.transform).toBe("");
  });
});
