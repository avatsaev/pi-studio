/**
 * Fork UI state — the "Fork from…" picker and the forks in flight. A fork creates a NEW session at
 * once (no confirm step, `swe/features/conversation-fork.md` D3), so the only dialog left is the
 * picker, opened when a clicked row cannot be matched to a Pi entry safely or from the session "⋮"
 * menu. Shared globally across every open chat pane, since only one picker is ever open. A
 * dedicated store rather than folding into `ui-store.ts`: the fork-domain state is richer than that
 * store's `{ id, x, y }` menu-target shape.
 *
 * `pending` holds at most one fork per SOURCE agent, from the click to the daemon's answer: the
 * clicked row's button shows a spinner (`ordinal`), every other fork control of that session is
 * disabled, and a second click is refused (`begin` returns false) — one in-flight fork per source,
 * so a double-click never creates two sessions.
 *
 * `triggerElement` — the control that opened the picker, captured by the CALLER synchronously at
 * click-time (never re-derived from `document.activeElement` here: the picker opens from inside an
 * async `forkMessages()` callback, by which point focus could have moved). `ForkDialog` restores
 * focus to it on close.
 */

import { create } from "zustand";
import type { ForkTarget } from "../features/chat/fork-correlation.js";

export type ForkDialogState =
  | { status: "closed" }
  | {
      status: "picker";
      agentId: string;
      messages: ForkTarget[];
      triggerElement: HTMLElement | null;
    };

/** A fork in flight for one source agent. */
export interface PendingFork {
  /** The clicked row's ordinal among the session's confirmed user rows, or `null` when the fork
   * was started from the picker or the session menu (no row button shows the spinner). */
  ordinal: number | null;
}

interface ForkStoreState {
  dialog: ForkDialogState;
  /** Forks in flight, keyed by SOURCE agent id. */
  pending: Readonly<Record<string, PendingFork>>;
  /** Starts a fork for `agentId`. False (and no change) when that agent already has one in flight. */
  begin(agentId: string, ordinal: number | null): boolean;
  /** The fork (or the message listing before it) for `agentId` settled, either way. */
  end(agentId: string): void;
  /** Opens the picker over `messages`; focus returns to `triggerElement` on close. */
  openPicker(agentId: string, messages: ForkTarget[], triggerElement: HTMLElement | null): void;
  close(): void;
}

export const useForkStore = create<ForkStoreState>()((set, get) => ({
  dialog: { status: "closed" },
  pending: {},
  begin: (agentId, ordinal) => {
    if (get().pending[agentId] !== undefined) return false;
    set((s) => ({ pending: { ...s.pending, [agentId]: { ordinal } } }));
    return true;
  },
  end: (agentId) =>
    set((s) => {
      if (s.pending[agentId] === undefined) return s;
      const { [agentId]: _settled, ...rest } = s.pending;
      return { pending: rest };
    }),
  openPicker: (agentId, messages, triggerElement) =>
    set({ dialog: { status: "picker", agentId, messages, triggerElement } }),
  close: () => set({ dialog: { status: "closed" } }),
}));
