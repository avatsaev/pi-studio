import type { Virtualizer } from "@tanstack/react-virtual";

/** How long after the last scroll event (or wheel/touch input) a scroll counts as still in motion. */
const SETTLE_MS = 150;

type TimelineVirtualizer = Virtualizer<HTMLDivElement, Element>;

/**
 * Scroll corrections that wait for the user's scroll to end.
 *
 * The virtualizer keeps the visible rows still while rows above the view get their real height by
 * writing `scrollTop`. Safari on macOS scrolls on its own thread and shows the moved rows and the
 * matching scroll write one frame apart, so every correction during a trackpad scroll flashes the
 * whole timeline by the correction's size. Here a correction that arrives while the user is
 * scrolling is not written: the inner element is translated by the same amount instead (`pending`
 * pixels), and the sum is written once, `SETTLE_MS` after the scroll stops.
 *
 * The virtualizer sees the logical offset, `scrollTop + pending`. A translated inner element also
 * shrinks or grows the scroll height by `pending`, so a distance from the end measured on the
 * element (`scrollHeight - scrollTop - clientHeight`) already equals the logical one. Cost: during
 * a scroll, the first `pending` pixels of loaded history are out of reach until it settles.
 */
export interface DeferredScroll {
  setInner: (el: HTMLElement | null) => void;
  observeElementOffset: (
    instance: TimelineVirtualizer,
    cb: (offset: number, isScrolling: boolean) => void,
  ) => () => void;
  scrollToFn: (
    offset: number,
    options: { adjustments?: number; behavior?: ScrollBehavior },
    instance: TimelineVirtualizer,
  ) => void;
}

export function createDeferredScroll(): DeferredScroll {
  let inner: HTMLElement | null = null;
  let pending = 0;
  let lastInputAt = Number.NEGATIVE_INFINITY;
  // A pointer is held down on the scroller: a scrollbar drag scrolls with no input events at all.
  let pointerHeld = false;
  // Set while an element is observed: (re)starts the wait for the scroll to settle.
  let armSettle: (() => void) | null = null;
  // The virtualizer's offset callback, set while an element is observed.
  let report: ((offset: number, isScrolling: boolean) => void) | null = null;

  const setPending = (next: number): void => {
    pending = next;
    if (inner) inner.style.transform = next === 0 ? "" : `translateY(${-next}px)`;
  };

  const write = (el: HTMLElement, top: number, behavior?: ScrollBehavior): void => {
    // Transform first: it gives the scroll height back, so the write is not clamped.
    setPending(0);
    el.scrollTo({ top, behavior });
  };

  return {
    setInner: (el) => {
      inner = el;
      if (el) setPending(pending);
    },

    observeElementOffset: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return () => {};
      const doc = el.ownerDocument;
      let settleTimer: ReturnType<typeof setTimeout> | undefined;

      // What the reader did decides whether a scroll is theirs, never the scroll event itself: the
      // browser also scrolls when content shrinks under the view or when our own write lands, and
      // treating those as the reader's would hold the very corrections that keep the tail followed.
      const markInput = (): void => {
        lastInputAt = performance.now();
      };
      const onPointerDown = (): void => {
        pointerHeld = true;
        markInput();
      };
      const onPointerUp = (): void => {
        pointerHeld = false;
      };
      const settle = (): void => {
        settleTimer = undefined;
        if (performance.now() - lastInputAt < SETTLE_MS || pointerHeld) {
          settleTimer = setTimeout(settle, SETTLE_MS);
          return;
        }
        if (pending !== 0) write(el, el.scrollTop + pending);
        cb(el.scrollTop + pending, false);
      };
      armSettle = (): void => {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(settle, SETTLE_MS);
      };
      const onScroll = (): void => {
        // Near either end the held offset would show empty space (or hide the first rows) and keep
        // the older-pages trigger, which reads `scrollTop`, from firing on time: write it now.
        const logical = el.scrollTop + pending;
        const edge = 2 * el.clientHeight;
        const max = el.scrollHeight + pending - el.clientHeight;
        if (pending !== 0 && (logical < edge || logical > max - edge)) write(el, logical);
        cb(el.scrollTop + pending, true);
        armSettle?.();
      };

      report = cb;
      el.addEventListener("scroll", onScroll, { passive: true });
      el.addEventListener("wheel", markInput, { passive: true });
      el.addEventListener("touchstart", markInput, { passive: true });
      el.addEventListener("touchmove", markInput, { passive: true });
      el.addEventListener("keydown", markInput, { passive: true });
      el.addEventListener("pointerdown", onPointerDown, { passive: true });
      doc.addEventListener("pointerup", onPointerUp, { passive: true });
      doc.addEventListener("pointercancel", onPointerUp, { passive: true });
      return () => {
        clearTimeout(settleTimer);
        armSettle = null;
        report = null;
        pointerHeld = false;
        el.removeEventListener("scroll", onScroll);
        el.removeEventListener("wheel", markInput);
        el.removeEventListener("touchstart", markInput);
        el.removeEventListener("touchmove", markInput);
        el.removeEventListener("keydown", markInput);
        el.removeEventListener("pointerdown", onPointerDown);
        doc.removeEventListener("pointerup", onPointerUp);
        doc.removeEventListener("pointercancel", onPointerUp);
      };
    },

    scrollToFn: (offset, { adjustments = 0, behavior }, instance) => {
      const el = instance.scrollElement;
      if (!el) return;
      const target = offset + adjustments;
      const inMotion = pointerHeld || performance.now() - lastInputAt < SETTLE_MS;
      if (inMotion && behavior !== "smooth") {
        setPending(target - el.scrollTop);
        armSettle?.();
      } else {
        write(el, target, behavior);
        // The virtualizer learns the offset from the scroll event, a frame later; a row measured
        // meanwhile would be corrected against the old one and the write undone. A write that lands
        // beyond the scroll height (a row appended, its height not in the DOM yet) is clamped by the
        // browser, so what is reported is the target, not what `scrollTop` reads now.
        if (behavior !== "smooth") report?.(target, false);
      }
    },
  };
}
