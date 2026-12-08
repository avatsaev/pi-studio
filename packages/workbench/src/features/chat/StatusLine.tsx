/**
 * StatusLine — the single busy-status slot of a chat, one line directly above the composer card
 * (swe/features/agent-status-line.md). `deriveStatusLine` decides what it says; this reads the
 * stores, ticks the elapsed timer once per second only while it is on screen, and renders it:
 * `<phrase> · m:ss` at the left, the stop hint at the right, or — while an extension dialog is
 * pending — the amber "Waiting for your answer above" with a Show button.
 *
 * The Esc behaviour is not here: whoever owns it passes the arm deadline as `stopArmedUntil`.
 */

import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { useAgentUiPending } from "../agent-ui/agent-ui-store.js";
import { useIsCompacting } from "../../hooks/use-is-compacting.js";
import { useSessionStore } from "../../stores/session-store.js";
import { tabIds, useIsTabVisible } from "../../stores/tab-store.js";
import type { TimelineRow } from "../../timeline/row-model.js";
import { deriveStatusLine, formatElapsed } from "./status-line.js";
import styles from "./StatusLine.module.css";

export interface StatusLineProps {
  sessionId: string;
  /** Deadline (epoch ms) of the armed first Esc; the hint reads "Press Esc again to stop" until then. */
  stopArmedUntil?: number;
}

const NO_ROWS: TimelineRow[] = [];
const TICK_MS = 1000;

/** `ChatPanel` marks its panel with this attribute; the pending dialog lives somewhere inside it. */
const PANEL_ATTR = "data-chat-session";
/** `AskCard`'s pending card: `role="group"` named "Question in <session>" (resolved and collapsed
 *  cards are static rows and carry neither). Oldest first in DOM order. */
const PENDING_CARD_SELECTOR = '[role="group"][aria-label^="Question in "]';
/** The timeline's own affordance for "scroll to the newest row" — present only when detached. */
const JUMP_TO_LATEST_SELECTOR = 'button[aria-label="Jump to latest"]';
/** Frames to wait for the virtualized timeline to mount the card after jumping to the tail. */
const FIND_RETRY_FRAMES = 6;

/** The moment `active` last turned true (client clock); `undefined` while inactive. */
function useSince(active: boolean): number | undefined {
  const [since, setSince] = useState<number | undefined>(undefined);
  if (active && since === undefined) setSince(Date.now());
  else if (!active && since !== undefined) setSince(undefined);
  return since;
}

function revealCard(card: HTMLElement): void {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  card.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" });
  card.focus({ preventScroll: true });
}

/** Scroll the session's first pending dialog into view and focus it. The timeline is virtualized,
 *  so a card scrolled far away is not in the DOM: jump to the tail first, then look for it. */
function showPendingDialog(from: HTMLElement | null, sessionId: string): void {
  const panel = from?.closest<HTMLElement>(`[${PANEL_ATTR}="${CSS.escape(sessionId)}"]`);
  if (!panel) return;
  const found = panel.querySelector<HTMLElement>(PENDING_CARD_SELECTOR);
  if (found) {
    revealCard(found);
    return;
  }
  panel.querySelector<HTMLElement>(JUMP_TO_LATEST_SELECTOR)?.click();
  let frames = FIND_RETRY_FRAMES;
  const retry = (): void => {
    const card = panel.querySelector<HTMLElement>(PENDING_CARD_SELECTOR);
    if (card) revealCard(card);
    else if (--frames > 0) requestAnimationFrame(retry);
  };
  requestAnimationFrame(retry);
}

export function StatusLine({ sessionId, stopArmedUntil }: StatusLineProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const status = useSessionStore((s) => s.sessions[sessionId]?.status ?? "idle");
  const rows = useSessionStore((s) => s.sessions[sessionId]?.timeline.rows ?? NO_ROWS);
  const agentId = useSessionStore((s) => s.sessions[sessionId]?.agentId);
  const compacting = useIsCompacting(sessionId);
  const pendingDialogs = useAgentUiPending(agentId ?? "").length;
  const tabVisible = useIsTabVisible(tabIds.chat(sessionId));
  const [now, setNow] = useState(() => Date.now());
  // The turn's timer runs from the first `running` seen; a compaction's from its own start.
  const turnStartedAt = useSince(status === "running");
  const compactStartedAt = useSince(compacting);

  const line = deriveStatusLine({
    status,
    compacting,
    pendingDialogs,
    rows,
    turnStartedAt: compacting ? compactStartedAt : turnStartedAt,
    stopArmedUntil,
    now,
  });

  const ticking = tabVisible && (line.kind === "working" || line.kind === "compacting");
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [ticking]);

  // The armed hint must drop at the deadline, not up to a tick later.
  useEffect(() => {
    if (!ticking || stopArmedUntil === undefined) return;
    const wait = stopArmedUntil - Date.now();
    if (wait <= 0) return;
    const id = setTimeout(() => setNow(Date.now()), wait);
    return () => clearTimeout(id);
  }, [ticking, stopArmedUntil]);

  if (line.kind === "hidden") return null;

  if (line.kind === "waiting") {
    return (
      <div ref={rootRef} className={styles.root}>
        <div className={clsx(styles.line, styles.waiting)}>
          <span className={styles.waitingText} aria-live="polite">
            Waiting for your answer above
          </span>
          <button
            type="button"
            className={styles.show}
            onClick={() => showPendingDialog(rootRef.current, sessionId)}
          >
            Show
          </button>
        </div>
      </div>
    );
  }

  const phrase = line.kind === "compacting" ? "Compacting context" : line.phrase;
  return (
    <div ref={rootRef} className={styles.root}>
      <div className={styles.line}>
        <span className={styles.left}>
          <span className={styles.phrase} aria-live="polite" title={phrase}>
            {phrase}
          </span>
          <span className={styles.timer}>{formatElapsed(now - line.startedAt)}</span>
        </span>
        <span className={clsx(styles.hint, line.stopArmed && styles.hintArmed)}>
          {line.stopArmed ? "Press Esc again to stop" : "Esc Esc to stop"}
        </span>
      </div>
    </div>
  );
}
