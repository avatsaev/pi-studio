/**
 * One-shot messages for a session's composer about a model switch made from outside it (the
 * Alt+] / Alt+[ shortcut lives in the global keymap, the note and the refusal text in the
 * composer). The composer consumes its session's notice as soon as it appears.
 */

import { create } from "zustand";

export interface ModelSwitchNotice {
  /** `note`: the switch happened (`Model: <label>`); `error`: the daemon refused it. */
  kind: "note" | "error";
  text: string;
}

interface ModelSwitchNoticeState {
  notices: Record<string, ModelSwitchNotice>;
  show(sessionId: string, notice: ModelSwitchNotice): void;
  /** Pops and returns the session's notice, or `undefined` when there is none. */
  consume(sessionId: string): ModelSwitchNotice | undefined;
}

export const useModelSwitchNoticeStore = create<ModelSwitchNoticeState>()((set, get) => ({
  notices: {},

  show(sessionId, notice) {
    set((s) => ({ notices: { ...s.notices, [sessionId]: notice } }));
  },

  consume(sessionId) {
    const notice = get().notices[sessionId];
    if (notice === undefined) return undefined;
    set((s) => {
      const next = { ...s.notices };
      delete next[sessionId];
      return { notices: next };
    });
    return notice;
  },
}));
