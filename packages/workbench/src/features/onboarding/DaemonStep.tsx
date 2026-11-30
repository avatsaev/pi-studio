/**
 * DaemonStep — where the daemon runs (`swe/features/desktop-onboarding.md` § 4; grill D3, D21, D27, P3,
 * P4, P8, P10). Four cards as a radio group ("This machine", an SSH host, an address, a pairing
 * link); the chosen kind's form below them (`DaemonForm` with the kind fixed) or nothing for "This
 * machine"; then, once submitted, the progress with the Daemons screen's texts. A failure shows its
 * reason with Retry and "Choose another"; nothing leads back while the connection is awaited (D27).
 * On the existing stage (D20) only the progress shows: no choice is offered.
 *
 * What the step decides is `daemon-step.ts` and `onboarding-flow.ts`; its effects are
 * `use-daemon-step.ts` (the follower that turns the host's states into the flow's outcome is mounted
 * by `Onboarding`, not here).
 */

import { useId, useState } from "react";
import { Button, Spinner } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { type FormMode } from "../daemons/daemon-form.js";
import { DaemonForm } from "../daemons/DaemonForm.js";
import { daemonCards, daemonPrimaryLabel } from "./daemon-step.js";
import {
  type DaemonKind,
  type DaemonOutcome,
  canChooseAnother,
  canGoBack,
} from "./onboarding-flow.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import { chooseAnotherDaemon, retryDaemon, submitAttempt, submitLocal } from "./use-daemon-step.js";
import styles from "./DaemonStep.module.css";

const FORM_ID = "onboarding-daemon-form";
const ADD_MODE: FormMode = { type: "add" };

const NEW_TITLE = "Where should the daemon run?";
const EXISTING_TITLE = "Connecting to your daemon";

/** The primary button of a chosen kind: "This machine" starts, the others submit their form. */
function submitChoice(kind: DaemonKind): void {
  if (kind === "local") {
    void submitLocal();
    return;
  }
  const form = document.getElementById(FORM_ID);
  if (form instanceof HTMLFormElement) form.requestSubmit();
}

export function DaemonStep({ flow, dispatch }: StepProps) {
  const { daemon } = flow;
  const onBack = canGoBack(flow) ? () => dispatch({ type: "back" }) : undefined;
  if (daemon.phase === "connecting") {
    return (
      <ProgressStep
        flow={flow}
        outcome={daemon.outcome}
        title={flow.stage === "existing" ? EXISTING_TITLE : NEW_TITLE}
        onBack={onBack}
      />
    );
  }
  return (
    <ChoiceStep
      chosen={daemon.phase === "form" ? daemon.kind : null}
      onChoose={(kind) => dispatch({ type: "chooseKind", kind })}
      onBack={onBack}
    />
  );
}

function ChoiceStep({
  chosen,
  onChoose,
  onBack,
}: {
  chosen: DaemonKind | null;
  onChoose(kind: DaemonKind): void;
  onBack: (() => void) | undefined;
}) {
  const name = useId();
  const { daemons, onboarding } = getHost();
  const cards = daemonCards(onboarding?.current().localDownloadBytes);
  return (
    <StepFrame
      step="daemon"
      title={NEW_TITLE}
      primary={
        chosen === null
          ? { label: "Continue", disabled: true, onClick: () => {} }
          : { label: daemonPrimaryLabel(chosen), onClick: () => submitChoice(chosen) }
      }
      onBack={onBack}
    >
      <div className={styles.cards} role="radiogroup" aria-label="Where the daemon runs">
        {cards.map((card) => (
          <label
            key={card.kind}
            className={
              card.disabled
                ? styles.cardDisabled
                : chosen === card.kind
                  ? styles.cardChosen
                  : styles.card
            }
          >
            <input
              type="radio"
              className={styles.radio}
              name={name}
              value={card.kind}
              checked={chosen === card.kind}
              disabled={card.disabled}
              aria-disabled={card.disabled ? "true" : undefined}
              data-onboarding-choice={card.kind}
              onChange={() => onChoose(card.kind)}
            />
            <span className={styles.cardTitle}>{card.title}</span>
            <span className={styles.cardText}>{card.text}</span>
          </label>
        ))}
      </div>
      {chosen !== null && chosen !== "local" && daemons && (
        <div className={styles.form}>
          <DaemonForm
            key={chosen}
            daemons={daemons}
            mode={ADD_MODE}
            kind={chosen}
            formId={FORM_ID}
            onClose={onBack ?? (() => {})}
            onSaved={(_reconnect, added) => void submitAttempt(chosen, added)}
          />
        </div>
      )}
    </StepFrame>
  );
}

function ProgressStep({
  flow,
  outcome,
  title,
  onBack,
}: {
  flow: StepProps["flow"];
  outcome: DaemonOutcome;
  title: string;
  onBack: (() => void) | undefined;
}) {
  // "Choose another" removes the attempt's entry first; the button waits for it.
  const [leaving, setLeaving] = useState(false);
  const failed = outcome.status === "failed" ? outcome : null;
  const actions = failed && (
    <>
      {failed.retry !== null && (
        <Button size="sm" variant="secondary" disabled={leaving} onClick={retryDaemon}>
          Retry
        </Button>
      )}
      {canChooseAnother(flow) && (
        <Button
          size="sm"
          variant="outline"
          disabled={leaving}
          onClick={() => {
            setLeaving(true);
            void chooseAnotherDaemon().finally(() => setLeaving(false));
          }}
        >
          Choose another
        </Button>
      )}
    </>
  );
  return (
    <StepFrame
      step="daemon"
      title={title}
      primary={{ label: "Continue", disabled: true, onClick: () => {} }}
      onBack={onBack}
      actions={actions}
    >
      {failed ? (
        <div className={styles.failure} role="alert">
          <span className={styles.failureReason}>{failed.reason}</span>
          {failed.detail && <pre className={styles.failureDetail}>{failed.detail}</pre>}
        </div>
      ) : (
        <div className={styles.progress} role="status">
          <Spinner size="sm" aria-label="Connecting" />
          <span className={styles.progressText}>
            {outcome.status === "waiting" ? outcome.text : "Connected"}
          </span>
        </div>
      )}
    </StepFrame>
  );
}
