/**
 * StepFrame — the frame of every non-welcome step (`swe/features/desktop-onboarding.md` § 4, § 5): the
 * step root with `data-onboarding-step` (O15), the title that takes focus on entry, the content,
 * and a footer with the step's own buttons, Back and the primary button (no footer when a step has
 * none of them). It binds Enter and Alt+Left
 * (`stepKeyAction`) while mounted. The content scrolls from a 480 × 320 window upwards and the
 * footer stays in view. The welcome screens have their own frame (`WelcomeScreens`).
 *
 * A step component renders one `StepFrame` and puts what is specific to it in the props; the frame
 * itself does not change when a step is replaced.
 */

import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@av-pi-studio/ui-library";
import { type OnboardingStep } from "./onboarding-flow.js";
import { stepKeyAction, stepKeyTarget } from "./step-keys.js";
import styles from "./StepFrame.module.css";

export interface StepFramePrimary {
  label: string;
  /** A disabled primary button is not activated by Enter either. */
  disabled?: boolean;
  onClick(): void;
}

export interface StepFrameProps {
  step: OnboardingStep;
  title: string;
  /** The step's main button and Enter; absent (the science step's wait and questions): no primary button and Enter does nothing. */
  primary?: StepFramePrimary;
  /** Back and Alt+Left; absent: neither is offered. */
  onBack?(): void;
  /** The step's other buttons (Skip, Retry, "Choose another"), before Back. */
  actions?: ReactNode;
  children?: ReactNode;
}

/** The frame's key handling, over the live props. */
function onKeyDown(
  event: KeyboardEvent,
  latest: { primary?: StepFramePrimary; onBack?: () => void },
): void {
  if (event.defaultPrevented) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const action = stepKeyAction(event, stepKeyTarget(target));
  if (action === "primary" && latest.primary && !latest.primary.disabled) latest.primary.onClick();
  else if (action === "back" && latest.onBack) latest.onBack();
  else return;
  event.preventDefault();
}

export function StepFrame({ step, title, primary, onBack, actions, children }: StepFrameProps) {
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  // The latest props, read by the one document listener below.
  const latest = useRef({ primary, onBack });
  latest.current = { primary, onBack };

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event, latest.current);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  return (
    <div className={styles.root} data-onboarding-step={step}>
      <div className={styles.content}>
        <h2 ref={titleRef} className={styles.title} tabIndex={-1}>
          {title}
        </h2>
        {children}
      </div>
      {(primary || onBack || actions) && (
        <div className={styles.footer}>
          <div className={styles.actions}>
            {actions}
            {onBack && (
              <Button variant="outline" size="sm" onClick={onBack}>
                Back
              </Button>
            )}
            {primary && (
              <Button size="sm" disabled={primary.disabled} onClick={primary.onClick}>
                {primary.label}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
