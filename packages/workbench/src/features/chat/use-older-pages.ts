/**
 * The DOM half of `older-pages.ts`: asks for the page before the window when the scroller comes
 * near its top, one request at a time, and keeps the status the timeline shows at its top.
 */

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { useClient } from "../../lib/connection/connection-store.js";
import { useSessionStore } from "../../stores/session-store.js";
import { loadOlderPage, shouldRequestOlderPage, type OlderPageStatus } from "./older-pages.js";

export interface OlderPages {
  status: OlderPageStatus;
  /** Requests the page again after a failure. */
  retry: () => void;
}

/** `readScrollTop`: the scroller's logical offset (`DeferredScroll.scrollTop`), which is not its
 * `scrollTop` while scroll corrections are held. */
export function useOlderPages(
  sessionId: string,
  scrollRef: RefObject<HTMLDivElement | null>,
  readScrollTop: (el: HTMLElement) => number,
): OlderPages {
  const client = useClient();
  const [status, setStatus] = useState<OlderPageStatus>("idle");
  // What the scroll handler reads: it runs outside React and must never see a stale render's value.
  const statusRef = useRef<OlderPageStatus>("idle");
  const changeStatus = useCallback((next: OlderPageStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const load = useCallback(async () => {
    if (!client || statusRef.current === "loading") return;
    changeStatus("loading");
    const outcome = await loadOlderPage(client, sessionId);
    changeStatus(outcome === "failed" ? "failed" : "idle");
  }, [client, sessionId, changeStatus]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => {
      const timeline = useSessionStore.getState().sessions[sessionId]?.timeline;
      const wanted = shouldRequestOlderPage({
        scrollTop: readScrollTop(el),
        clientHeight: el.clientHeight,
        hasOlder: timeline?.hasOlder ?? false,
        status: statusRef.current,
      });
      if (wanted) void load();
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, [scrollRef, sessionId, load, readScrollTop]);

  // A window replaced by a snapshot (reconnect, fork) is a different situation than the failed
  // request was made for: the next scroll may ask again.
  const timelineId = useSessionStore((s) => s.sessions[sessionId]?.timeline.timelineId);
  const seqStart = useSessionStore((s) => s.sessions[sessionId]?.timeline.seqStart);
  useEffect(() => {
    if (statusRef.current === "failed") changeStatus("idle");
  }, [timelineId, seqStart, changeStatus]);

  const retry = useCallback(() => void load(), [load]);
  return { status, retry };
}
