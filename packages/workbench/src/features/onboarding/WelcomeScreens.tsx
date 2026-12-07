/**
 * WelcomeScreens — the five welcome screens (`swe/features/desktop-onboarding.md` § 4, § 5): a
 * headline, an image, the text, five dots, Back, Continue (the last: "Get started") and an optional
 * "Skip intro". Controlled: the caller owns the step. The onboarding page maps `onStep` to the flow's
 * `continue`/`back`, `onFinish` to `continue` and `onSkip` to `skipIntro`; the tour replay keeps the
 * step in local state.
 *
 * Keyboard (P16, `welcomeKeyAction`): ←/→ and the dots move between the screens, Alt+Left goes back,
 * Enter activates the primary button; none of them in a text field. Focus moves to the headline on
 * each screen. A missing or broken image keeps its box; the headline and the text stay. The
 * content scrolls from a 480 × 320 window upwards, the footer stays in view.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@av-pi-studio/ui-library";
import { type WelcomeStep, WELCOME_STEPS } from "./onboarding-flow.js";
import {
  WELCOME_SCREENS,
  type WelcomeKeyTarget,
  type WelcomeScreen,
  welcomeImageSources,
  welcomeKeyAction,
} from "./welcome-screens.js";
import styles from "./WelcomeScreens.module.css";

export interface WelcomeScreensProps {
  step: WelcomeStep;
  /** A dot, ←/→ or Back chose a screen. */
  onStep(step: WelcomeStep): void;
  /** "Get started" on the last screen. */
  onFinish(): void;
  /** "Skip intro"; absent: no such button. */
  onSkip?(): void;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function reducedMotionNow(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

function keyTarget(target: EventTarget | null): WelcomeKeyTarget {
  if (!(target instanceof HTMLElement)) return "other";
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return "field";
  return /^(BUTTON|A)$/.test(target.tagName) ? "control" : "other";
}

export function WelcomeScreens({ step, onStep, onFinish, onSkip }: WelcomeScreensProps) {
  const index = WELCOME_STEPS.indexOf(step);
  const screen: WelcomeScreen = WELCOME_SCREENS[index]!;
  const last = index === WELCOME_STEPS.length - 1;
  const headlineRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headlineRef.current?.focus({ preventScroll: true });
  }, [step]);

  const primary = () => (last ? onFinish() : onStep(WELCOME_STEPS[index + 1]!));

  // The latest handlers, read by the one document listener below.
  const latest = useRef({ index, last, onStep, primary });
  latest.current = { index, last, onStep, primary };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented) return;
      const action = welcomeKeyAction(event, keyTarget(event.target));
      if (action === null) return;
      const { index: at, last: atEnd, onStep: go, primary: activate } = latest.current;
      if (action === "primary") activate();
      else if (action === "previous" && at > 0) go(WELCOME_STEPS[at - 1]!);
      else if (action === "next" && !atEnd) go(WELCOME_STEPS[at + 1]!);
      else return;
      event.preventDefault();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className={styles.root} data-onboarding-step={step}>
      <div className={styles.content}>
        <WelcomeImage key={step} screen={screen} />
        <h2 ref={headlineRef} className={styles.headline} tabIndex={-1}>
          {screen.headline}
        </h2>
        <p className={styles.text}>{screen.text}</p>
      </div>
      <div className={styles.footer}>
        <div className={styles.dots} role="group" aria-label="Intro screens">
          {WELCOME_STEPS.map((dotStep, dot) => (
            <button
              key={dotStep}
              type="button"
              className={dot === index ? styles.dotCurrent : styles.dot}
              aria-label={`Screen ${dot + 1} of ${WELCOME_STEPS.length}`}
              aria-current={dot === index ? "step" : undefined}
              onClick={() => onStep(dotStep)}
            />
          ))}
        </div>
        <div className={styles.actions}>
          {onSkip && (
            <Button variant="ghost" size="sm" onClick={onSkip}>
              Skip intro
            </Button>
          )}
          {index > 0 && (
            <Button variant="outline" size="sm" onClick={() => onStep(WELCOME_STEPS[index - 1]!)}>
              Back
            </Button>
          )}
          <Button size="sm" onClick={primary}>
            {last ? "Get started" : "Continue"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The screen's image in a box of its own aspect ratio. The animated file is skipped under reduced
 * motion; a file that fails to load gives way to the next, and when none loads the empty box stays.
 */
function WelcomeImage({ screen }: { screen: WelcomeScreen }) {
  const reducedMotion = useSyncExternalStore(subscribeReducedMotion, reducedMotionNow);
  const [failed, setFailed] = useState(0);
  const src = welcomeImageSources(screen, reducedMotion)[failed];
  return (
    <div className={styles.media}>
      {src !== undefined && (
        <img
          key={src}
          className={styles.image}
          src={src}
          alt={screen.alt}
          draggable={false}
          onError={() => setFailed((count) => count + 1)}
        />
      )}
    </div>
  );
}
