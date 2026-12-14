/**
 * Fork affordance wiring — combines the session-level visibility gate (`fork-gate.ts`), the per-row
 * ordinal map, and the click handlers that bind the fork flows (`fork-run.ts`) to the connected
 * client. A click forks at once: the new session opens in a tab with the message in its composer
 * (`fork-result.ts`); only a row that cannot be matched to a Pi entry safely opens the picker
 * (`ForkDialog`, driven by `stores/fork-store.ts`). The in-flight fork of a source agent is shared
 * through that store, so the clicked row's button spins and the session's other fork controls
 * disable.
 */

import { useCallback, useMemo } from "react";
import { useClient, useConnectionStore } from "../../lib/connection/connection-store.js";
import type { SessionEntry } from "../../stores/session-store.js";
import { useForkStore } from "../../stores/fork-store.js";
import { buildConfirmedOrdinalByRowId, collectConfirmedUserRows } from "./fork-correlation.js";
import { canOfferFork } from "./fork-gate.js";
import { forkFromPicker, forkFromRow, openForkPicker } from "./fork-run.js";

/** How many animation frames to wait for a new tab's composer to mount before giving up. */
const COMPOSER_MOUNT_FRAMES = 30;

/**
 * Puts the caret at the end of a session's composer. The session's chat tab was opened an instant
 * ago, so its composer mounts on one of the next frames: wait for it rather than assume it is there.
 */
export function focusComposerWhenMounted(
  sessionId: string,
  framesLeft = COMPOSER_MOUNT_FRAMES,
): void {
  window.requestAnimationFrame(() => {
    const textarea = document.querySelector<HTMLTextAreaElement>(
      `textarea[data-session-id="${sessionId}"]`,
    );
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    } else if (framesLeft > 0) {
      focusComposerWhenMounted(sessionId, framesLeft - 1);
    }
  });
}

export interface ForkRowWiring {
  /** Session-level gate — whether ANY row in this session can offer a fork button right now. */
  canFork: boolean;
  /** Confirmed user row id -> ordinal (transcript order among confirmed user rows). A row absent
   * from this map (pending/failed, or `canFork` false) never renders a button. */
  ordinalByRowId: ReadonlyMap<string, number>;
  /** A fork of this session is in flight: every fork button is disabled. */
  busy: boolean;
  /** The ordinal of the row whose button was clicked while a fork is in flight, if it was a row. */
  pendingOrdinal: number | null;
  /** Click handler for a row's fork button — `ordinal` is its `ordinalByRowId` value. */
  onForkFromRow: (ordinal: number) => void;
}

const EMPTY_ORDINALS: ReadonlyMap<string, number> = new Map();

/** The session-level fork visibility gate alone — shared by `useForkAction` (row buttons) and
 * `useForkMenu` (the "⋮" menu item), which must agree on the exact same predicate. */
export function useCanFork(session: SessionEntry | undefined): boolean {
  const serverInfo = useConnectionStore((s) => s.serverInfo);
  const forkNewSession = Boolean(serverInfo?.features?.["forkNewSession"]);
  return canOfferFork({
    forkNewSession,
    running: session?.status === "running",
    agentId: session?.agentId ?? null,
  });
}

export function useForkAction(session: SessionEntry): ForkRowWiring {
  const client = useClient();
  const canFork = useCanFork(session);
  const agentId = session.agentId;
  const pending = useForkStore((s) => (agentId ? s.pending[agentId] : undefined));

  const rows = session.timeline.rows;
  const hasOlder = session.timeline.hasOlder;
  const ordinalByRowId = useMemo(
    () => (canFork ? buildConfirmedOrdinalByRowId(rows) : EMPTY_ORDINALS),
    [canFork, rows],
  );

  const onForkFromRow = useCallback(
    (ordinal: number) => {
      if (!client || !agentId) return;
      // Captured synchronously, not after the async `forkMessages()` round trip: clicking a button
      // moves focus to it before `onClick` fires, so this reliably reads the fork button itself —
      // the control the picker returns focus to, if it opens.
      const triggerElement =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      void forkFromRow(
        client,
        {
          agentId,
          ordinal,
          confirmedTexts: collectConfirmedUserRows(rows),
          hasOlder,
          triggerElement,
        },
        focusComposerWhenMounted,
      );
    },
    [client, agentId, rows, hasOlder],
  );

  return {
    canFork,
    ordinalByRowId,
    busy: pending !== undefined,
    pendingOrdinal: pending?.ordinal ?? null,
    onForkFromRow,
  };
}

export interface ForkMenuWiring {
  /** Same session-level gate as `useForkAction` — hide the whole "⋮" item, never disable it for
   * the gate. */
  canFork: boolean;
  /** A fork of this session is in flight: the item is disabled. */
  busy: boolean;
  /** "Fork from…" menu item handler — always opens the picker, unlike the row affordance which
   * tries to match a specific message first. */
  openForkPicker: () => void;
}

export function useForkMenu(session: SessionEntry | undefined): ForkMenuWiring {
  const client = useClient();
  const canFork = useCanFork(session);
  const agentId = session?.agentId;
  const busy = useForkStore((s) => (agentId ? s.pending[agentId] !== undefined : false));

  const open = useCallback(() => {
    if (!client || !agentId) return;
    const triggerElement =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    void openForkPicker(client, agentId, triggerElement);
  }, [client, agentId]);

  return { canFork, busy, openForkPicker: open };
}

/** The picker's row handler: fork the chosen message at once. */
export function useForkFromPicker(): (agentId: string, entryId: string) => void {
  const client = useClient();
  return useCallback(
    (agentId, entryId) => {
      if (client) void forkFromPicker(client, agentId, entryId, focusComposerWhenMounted);
    },
    [client],
  );
}
