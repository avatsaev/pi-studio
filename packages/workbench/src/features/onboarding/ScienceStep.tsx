/**
 * ScienceStep — "Your science work" (`swe/features/desktop-onboarding.md` S1–S6, S9; grill D28–D32).
 * Entered only for "Scientist" on a daemon that can run the command (`science-step.ts#scienceEligible`).
 * It waits for the persona's pack request ("Installing science tools…", no buttons), then runs
 * `/molagent:onboarding` in a temporary agent (`science-work-store.ts`) and shows that agent's
 * current dialog with the workbench's `AskCard`, one at a time, in molagent's words. molagent's
 * non-interactive requests (status, notifications) are not dialogs and render nothing here. The step
 * ends only when the run does, or when the install failed: Enter, Back and Skip do nothing (D32).
 * What the step does is `science-step.ts#scienceStepPlan`; this binds it to the stores.
 */

import { useEffect } from "react";
import { Spinner } from "@av-pi-studio/ui-library";
import { useHomeDir } from "../../hooks/use-home-dir.js";
import { useOpenClient } from "../../lib/connection/connection-store.js";
import { useAgentUiPending } from "../agent-ui/agent-ui-store.js";
import { AskCard } from "../agent-ui/AskCard.js";
import { usePackInstallStore } from "./pack-install-store.js";
import { scienceStepPlan } from "./science-step.js";
import { useScienceWorkStore } from "./science-work-store.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import styles from "./ScienceStep.module.css";

/** The owning session's name in the card's accessible group name ("Question in MolAgent"). */
const SESSION_TITLE = "MolAgent";

export function ScienceStep({ dispatch }: StepProps) {
  const client = useOpenClient();
  const homeDir = useHomeDir();
  const pack = usePackInstallStore((s) => s.pack);
  const inFlight = usePackInstallStore((s) => s.inFlight);
  const response = usePackInstallStore((s) => s.response);
  const phase = useScienceWorkStore((s) => s.phase);
  const agentId = useScienceWorkStore((s) => s.agentId);
  const outcome = useScienceWorkStore((s) => s.outcome);
  const pending = useAgentUiPending(agentId ?? "");

  const plan = scienceStepPlan({ pack, inFlight, response }, phase, outcome);
  const ended = plan.kind === "end" ? plan.outcome : null;
  const starting = plan.kind === "start";

  useEffect(() => {
    if (ended !== null) dispatch({ type: "scienceEnded", outcome: ended });
  }, [ended, dispatch]);

  useEffect(() => {
    if (!starting || client === null || homeDir === null) return;
    // Read fresh: a second effect run (development remount) finds the run already begun.
    if (useScienceWorkStore.getState().phase === "idle") {
      void useScienceWorkStore.getState().run(client, homeDir);
    }
  }, [starting, client, homeDir]);

  const question = plan.kind === "run" ? pending[0] : undefined;
  return (
    <StepFrame step="science" title="Your science work">
      {question !== undefined ? (
        <div className={styles.card}>
          <AskCard
            key={question.requestId}
            item={{ kind: "pending", entry: question }}
            connector={false}
            autoFocus
            sessionTitle={SESSION_TITLE}
          />
        </div>
      ) : (
        <div className={styles.status} role="status">
          <Spinner size="sm" aria-label="Working" />
          <span>{plan.kind === "end" ? "" : plan.text}</span>
        </div>
      )}
    </StepFrame>
  );
}
