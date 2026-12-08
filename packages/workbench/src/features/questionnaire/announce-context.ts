/**
 * What `computeAnnouncements` needs to know about questionnaire forms (`swe/features/questionnaire-form.md`
 * § Announcements): which dialogs announce nothing because their call is being submitted, and which
 * dialog is the first of a recognised form (it announces the question count instead of its own title).
 * Pure over the two `AgentUiState`s of one commit; only the agents whose dialogs changed are bound.
 */

import { pendingForAgent, resolvedForAgent, type AgentUiState } from "@av-pi-studio/client";
import type { TimelineRow } from "../../timeline/row-model.js";
import { bindQuestionnaires } from "./binding.js";

export interface QuestionnaireAnnounceContext {
  readonly skipRequestIds: ReadonlySet<string>;
  readonly questionnaireCounts: ReadonlyMap<string, number>;
}

export interface QuestionnaireAnnounceEnv {
  /** The timeline rows of the session of `agentId`; empty when it has none locally. */
  rows(agentId: string): readonly TimelineRow[];
  /** This window is answering the dialogs of `callId` right now. */
  isSubmitting(agentId: string, callId: string): boolean;
}

/** Agents with a dialog that is new in `next`, pending or resolved. */
function changedAgents(prev: AgentUiState, next: AgentUiState): Set<string> {
  const agents = new Set<string>();
  for (const entry of Object.values(next.pending)) {
    if (prev.pending[entry.requestId] === undefined) agents.add(entry.agentId);
  }
  for (const entry of Object.values(next.resolved)) {
    if (prev.resolved[entry.requestId] === undefined) agents.add(entry.agentId);
  }
  return agents;
}

export function questionnaireAnnounceContext(
  prev: AgentUiState,
  next: AgentUiState,
  env: QuestionnaireAnnounceEnv,
): QuestionnaireAnnounceContext {
  const skipRequestIds = new Set<string>();
  const questionnaireCounts = new Map<string, number>();
  for (const agentId of changedAgents(prev, next)) {
    const rows = env.rows(agentId);
    if (rows.length === 0) continue;
    const binding = bindQuestionnaires(
      rows,
      pendingForAgent(next, agentId),
      resolvedForAgent(next, agentId),
    );
    let submitting = false;
    for (const [callId, view] of binding.byCallId) {
      if (view.kind !== "open") continue;
      if (env.isSubmitting(agentId, callId)) submitting = true;
      const first = view.pending[0];
      if (
        first !== undefined &&
        view.sentBefore === 0 &&
        prev.pending[first.entry.requestId] === undefined
      ) {
        questionnaireCounts.set(first.entry.requestId, view.questions.length);
      }
    }
    // One running questionnaire per agent is ever bound, so its owned dialogs are the call's own.
    if (submitting) for (const requestId of binding.owned) skipRequestIds.add(requestId);
  }
  return { skipRequestIds, questionnaireCounts };
}
