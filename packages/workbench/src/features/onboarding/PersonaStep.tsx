/**
 * PersonaStep — "Choose your workspace" (`swe/features/desktop-onboarding.md` § 4, R11; grill D6, D7):
 * two cards ("Coding", "Computational Chemistry - MolAgent"), each with a decorative icon above its
 * title, as a radio group (arrow keys and Space move and choose, native radios), "Coding" preselected
 * by the flow. Continue goes to the next step; nothing is applied here (the persona is applied once
 * the chosen daemon is connected, O12).
 */

import { Icon } from "@av-pi-studio/ui-library";
import { Atom, Code, type LucideIcon } from "lucide-react";
import { useId } from "react";
import { type Persona } from "./onboarding-flow.js";
import { type StepProps } from "./step-props.js";
import { StepFrame } from "./StepFrame.js";
import styles from "./PersonaStep.module.css";

interface PersonaCard {
  persona: Persona;
  icon: LucideIcon;
  title: string;
  text: string;
}

const PERSONA_CARDS: readonly PersonaCard[] = [
  {
    persona: "coding",
    icon: Code,
    title: "Coding",
    text: "AI-assisted software development and general-purpose coding.",
  },
  {
    persona: "scientist",
    icon: Atom,
    title: "Computational Chemistry - MolAgent",
    text: "AI-assisted molecular simulations, computational chemistry and materials research.",
  },
];

export function PersonaStep({ flow, dispatch }: StepProps) {
  const name = useId();
  return (
    <StepFrame
      step="persona"
      title="Choose your workspace"
      primary={{ label: "Continue", onClick: () => dispatch({ type: "continue" }) }}
      onBack={() => dispatch({ type: "back" })}
    >
      <div className={styles.cards} role="radiogroup" aria-label="Your workspace">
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
            <span className={styles.cardIcon}>
              <Icon icon={card.icon} size="lg" aria-hidden />
            </span>
            <span className={styles.cardTitle}>{card.title}</span>
            <span className={styles.cardText}>{card.text}</span>
          </label>
        ))}
      </div>
    </StepFrame>
  );
}
