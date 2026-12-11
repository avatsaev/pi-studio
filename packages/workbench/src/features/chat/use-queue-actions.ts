/**
 * Wiring of the queued-message controls (`queue-actions.ts`) to the connection, the stores and the
 * timeline: the feature flag, the per-row Edit / Send now handlers `Timeline` hands to `UserRow`,
 * and the "N queued" bar's state. Like `use-fork-action.ts`, hooks only; the decisions are pure.
 */

import { useCallback, useMemo } from "react";
import { useClient, useConnectionStore } from "../../lib/connection/connection-store.js";
import { useQueueActionStore } from "../../stores/queue-action-store.js";
import { useSessionStore, type SessionEntry } from "../../stores/session-store.js";
import type { TimelineRow } from "../../timeline/row-model.js";
import {
  canShowRowActions,
  countQueuedRows,
  editQueuedMessage,
  forceQueuedMessage,
  isActionableQueuedRow,
  showQueueBar,
} from "./queue-actions.js";

/** The handlers of one queued row's two buttons. */
export interface QueueRowActions {
  onEdit: () => void;
  onSendNow: () => void;
}

export interface QueueRowWiring {
  /** The handlers for `row`, or `null` when it offers no buttons right now. */
  actionsFor: (row: TimelineRow) => QueueRowActions | null;
}

const NO_ACTIONS: QueueRowWiring = { actionsFor: () => null };

function useSteeringControls(agentId: string | null | undefined): boolean {
  const serverInfo = useConnectionStore((s) => s.serverInfo);
  return Boolean(serverInfo?.features?.["steeringControls"]) && Boolean(agentId);
}

export function useQueueRowActions(session: SessionEntry): QueueRowWiring {
  const client = useClient();
  const enabled = useSteeringControls(session.agentId);
  const rowsInFlight = useQueueActionStore((s) => s.rows);
  const agentId = session.agentId;
  const forcing = useQueueActionStore((s) => (agentId ? (s.forcing[agentId] ?? 0) > 0 : false));
  const sessionId = session.id;

  return useMemo(() => {
    if (!client || !agentId || !enabled) return NO_ACTIONS;
    const state = { enabled, forcing, rowsInFlight };
    return {
      actionsFor(row: TimelineRow): QueueRowActions | null {
        if (!isActionableQueuedRow(row) || !canShowRowActions(row, state)) return null;
        const messageId = row.clientMessageId;
        return {
          onEdit: () => void editQueuedMessage(client, sessionId, agentId, messageId),
          onSendNow: () => void forceQueuedMessage(client, sessionId, agentId, messageId),
        };
      },
    };
  }, [client, agentId, enabled, forcing, rowsInFlight, sessionId]);
}

export interface QueueBarWiring {
  /** Whether the bar shows at all. */
  visible: boolean;
  /** Confirmed queued rows. */
  count: number;
  /** A Send now / Send all now runs: the button is disabled. */
  forcing: boolean;
  sendAllNow: () => void;
}

export function useQueueBar(sessionId: string): QueueBarWiring {
  const client = useClient();
  const agentId = useSessionStore((s) => s.sessions[sessionId]?.agentId ?? null);
  const enabled = useSteeringControls(agentId);
  const count = useSessionStore((s) => countQueuedRows(s.sessions[sessionId]?.timeline.rows ?? []));
  const forcing = useQueueActionStore((s) => (agentId ? (s.forcing[agentId] ?? 0) > 0 : false));

  const sendAllNow = useCallback(() => {
    if (!client || !agentId) return;
    void forceQueuedMessage(client, sessionId, agentId);
  }, [client, agentId, sessionId]);

  return { visible: showQueueBar(enabled, count), count, forcing, sendAllNow };
}
