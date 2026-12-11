/**
 * What the reader does to the timeline's scroller, tracked once for everyone who has to tell the
 * reader's scroll from the browser's or our own: `use-bottom-anchor.ts` (only a gesture detaches
 * from the tail) and `deferred-scroll.ts` (corrections wait while the reader scrolls). Each applies
 * its own window to `sinceInput()`.
 *
 * Input is what counts, never the `scroll` event: `wheel` / `touchmove` do not carry their resulting
 * scroll with them, and the browser also scrolls when content shrinks under the view or when a
 * write of ours lands. `pointerdown` covers scrollbar drags and click-drag text selection, which
 * scroll without `wheel` or `touchmove`; `keydown` covers PageUp / Home / arrows once focus sits
 * inside the scroller.
 */

export interface ScrollInput {
  /** Listen on `el` (and its document, for pointer releases); the returned function stops. */
  observe: (el: HTMLElement) => () => void;
  /** Milliseconds since the reader's last input on the scroller; `Infinity` before the first. */
  sinceInput: () => number;
  /** A pointer is held down on the scroller: a scrollbar drag scrolls with no input events at all. */
  pointerHeld: () => boolean;
}

export function createScrollInput(): ScrollInput {
  let lastInputAt = Number.NEGATIVE_INFINITY;
  let held = false;

  const markInput = (): void => {
    lastInputAt = performance.now();
  };
  const onPointerDown = (): void => {
    held = true;
    markInput();
  };
  const onPointerUp = (): void => {
    held = false;
  };

  return {
    observe: (el) => {
      const doc = el.ownerDocument;
      el.addEventListener("wheel", markInput, { passive: true });
      el.addEventListener("touchstart", markInput, { passive: true });
      el.addEventListener("touchmove", markInput, { passive: true });
      el.addEventListener("keydown", markInput, { passive: true });
      el.addEventListener("pointerdown", onPointerDown, { passive: true });
      doc.addEventListener("pointerup", onPointerUp, { passive: true });
      doc.addEventListener("pointercancel", onPointerUp, { passive: true });
      return () => {
        held = false;
        el.removeEventListener("wheel", markInput);
        el.removeEventListener("touchstart", markInput);
        el.removeEventListener("touchmove", markInput);
        el.removeEventListener("keydown", markInput);
        el.removeEventListener("pointerdown", onPointerDown);
        doc.removeEventListener("pointerup", onPointerUp);
        doc.removeEventListener("pointercancel", onPointerUp);
      };
    },
    sinceInput: () => performance.now() - lastInputAt,
    pointerHeld: () => held,
  };
}
