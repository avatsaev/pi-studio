/**
 * In-flight queue actions (Edit / Send now / Send all now on queued messages, `steeringControls`).
 * A row whose own request runs hides its buttons; while a Send now or Send all now runs for an
 * agent, every row's buttons are hidden and the bar's button is disabled (the turn is being
 * canceled, so a second force would only race it). Per window and not persisted: it only guards
 * this window's requests, the stream tells every window what the queue became.
 */

import { create } from "zustand";

interface QueueActionState {
  /** `clientMessageId`s whose own Edit or Send now request is in flight. */
  rows: Record<string, true>;
  /** Per agent id: how many Send now / Send all now requests are in flight. */
  forcing: Record<string, number>;
  startRow(messageId: string): void;
  endRow(messageId: string): void;
  startForce(agentId: string): void;
  endForce(agentId: string): void;
}

export const useQueueActionStore = create<QueueActionState>()((set) => ({
  rows: {},
  forcing: {},

  startRow(messageId) {
    set((s) => ({ rows: { ...s.rows, [messageId]: true } }));
  },

  endRow(messageId) {
    set((s) => {
      const rows = { ...s.rows };
      delete rows[messageId];
      return { rows };
    });
  },

  startForce(agentId) {
    set((s) => ({ forcing: { ...s.forcing, [agentId]: (s.forcing[agentId] ?? 0) + 1 } }));
  },

  endForce(agentId) {
    set((s) => {
      const forcing = { ...s.forcing };
      const left = (forcing[agentId] ?? 0) - 1;
      if (left > 0) forcing[agentId] = left;
      else delete forcing[agentId];
      return { forcing };
    });
  },
}));
