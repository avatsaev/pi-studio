/**
 * PersonaStep — "Coding" or "Scientist" (`swe/features/desktop-onboarding.md` § 4; grill D6, D7): two
 * cards as a radio group (arrow keys and Space move and choose, native radios), "Coding" preselected
 * by the flow. Continue goes to the next step; nothing is applied here (the persona is applied once
 * the chosen daemon is connected, O12).
 */

import { useId } from "react";
import { type Persona } from "./onboarding-flow.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import styles from "./PersonaStep.module.css";

interface PersonaCard {
  persona: Persona;
  title: string;
  text: string;
}

const PERSONA_CARDS: readonly PersonaCard[] = [
  {
    persona: "coding",
    title: "Coding",
    text: "Agentic coding with Pi. Changes nothing on the daemon.",
  },
  {
    persona: "scientist",
    title: "Scientist",
    text: "Adds the science tools (pi-molagent: molecular simulation skills) and turns the molecule viewer on, for this daemon.",
  },
];

export function PersonaStep({ flow, dispatch }: StepProps) {
  const name = useId();
  return (
    <StepFrame
      step="persona"
      title="What do you do with Pi Studio?"
      primary={{ label: "Continue", onClick: () => dispatch({ type: "continue" }) }}
      onBack={() => dispatch({ type: "back" })}
    >
      <div className={styles.cards} role="radiogroup" aria-label="Your kind of work">
        {PERSONA_CARDS.map((card) => (
          <label
            key={card.persona}
            className={flow.persona === card.persona ? styles.cardChosen : styles.card}
          >
            <input
              type="radio"
              className={styles.radio}
              name={name}
              value={card.persona}
              checked={flow.persona === card.persona}
              onChange={() => dispatch({ type: "choosePersona", persona: card.persona })}
            />
            <span className={styles.cardTitle}>{card.title}</span>
            <span className={styles.cardText}>{card.text}</span>
          </label>
        ))}
      </div>
    </StepFrame>
  );
}
