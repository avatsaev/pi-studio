/**
 * Animated disclosure region of a timeline row: grows from and shrinks to zero height when `open`
 * changes, by transitioning a one-row grid between `0fr` and `1fr` (every engine the app ships on
 * animates that; `interpolate-size` is Chromium-only). The children mount when it opens and unmount
 * once it has closed, so content passed as an element is only rendered while it shows.
 *
 * Mounting already open does not animate, so a row the virtualiser mounts by scrolling, or a
 * restored conversation, shows as it is. `prefers-reduced-motion: reduce` snaps (no transition runs,
 * so the children unmount at once). The timeline's virtualiser writes row positions straight to the
 * DOM on every resize (`directDomUpdates`), so the rows below follow the height frame by frame.
 */

import { useLayoutEffect, useRef, useState, type ReactNode, type TransitionEvent } from "react";
import styles from "./Collapse.module.css";

export interface CollapseProps {
  open: boolean;
  children: ReactNode;
}

export function Collapse({ open, children }: CollapseProps) {
  const ref = useRef<HTMLDivElement>(null);
  // `mounted`: the children are in the DOM (open, or still closing). `shown`: the track is at full height.
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);
  if (open && !mounted) setMounted(true);
  if (!open && shown) setShown(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    if (open && !shown) {
      // Lay the region out closed first, so the switch to open is a change the transition sees.
      el.getBoundingClientRect();
      setShown(true);
    } else if (!open && el.getAnimations().length === 0) {
      setMounted(false);
    }
  }, [open, shown]);

  function handleTransitionEnd(event: TransitionEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !open) setMounted(false);
  }

  // A closing transition that is cancelled never ends: the tab went `display:none` under it. One
  // that was only replaced (an opening region closed again halfway) has its successor running.
  function handleTransitionCancel(event: TransitionEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || open) return;
    if (event.currentTarget.getAnimations().length === 0) setMounted(false);
  }

  if (!mounted) return null;
  return (
    <div
      ref={ref}
      className={styles.collapse}
      data-open={shown}
      onTransitionEnd={handleTransitionEnd}
      onTransitionCancel={handleTransitionCancel}
    >
      <div className={styles.content}>{children}</div>
    </div>
  );
}
