/**
 * The five welcome screens' content (`swe/features/desktop-onboarding.md` § 4; grill D4, D23, D24,
 * O16): the topics, their placeholder texts (the owner replaces them), the bundled images
 * (screenshots of the app, see `desktop/ATTRIBUTION.md`) and their alt text, and which image a
 * screen shows. No React: `WelcomeScreens` renders it, the onboarding page and the tour replay
 * both use it.
 *
 * Each screen has a still WebP (1440 × 810, shown at most 720 × 405 CSS pixels) and may have an
 * animated WebP of the same size. A file is at most 400 KiB and all of them together at most 2 MiB
 * (`welcome-assets.test.ts` enforces both). Images are imported assets, so they are bundled with
 * the workbench; `desktop/ATTRIBUTION.md` records them.
 */

import { type WelcomeStep } from "./onboarding-flow.js";
import welcome1 from "./assets/welcome-1.webp";
import welcome2 from "./assets/welcome-2.webp";
import welcome3 from "./assets/welcome-3.webp";
import welcome4 from "./assets/welcome-4.webp";
import welcome5 from "./assets/welcome-5.webp";

export interface WelcomeScreen {
  step: WelcomeStep;
  headline: string;
  /** Two to four sentences. */
  text: string;
  /** The still image: shown alone, or when the person prefers reduced motion. */
  still: string;
  /** The animated image of the same size; shown unless the person prefers reduced motion. */
  animated?: string;
  /** What the image shows, for a screen reader. */
  alt: string;
}

export const WELCOME_SCREENS: readonly WelcomeScreen[] = [
  {
    step: "welcome-1",
    headline: "Meet Pi Studio",
    text: "Pi Studio is a workbench for the Pi coding agent. A small program called the daemon runs the agent on a machine you choose, and this app is the window you work in.",
    still: welcome1,
    alt: "Pi Studio showing a conversation with the Pi agent: its reasoning, file reads and edits, and a test run as tool-call cards, with the project's files on the right",
  },
  {
    step: "welcome-2",
    headline: "Many sessions, side by side",
    text: "Keep several agents going at once, each in its own workspace. Arrange them in split panes and tabs, and they keep running when you close the window.",
    still: welcome2,
    alt: "Two agent sessions of one workspace side by side in split panes, with the session list for two workspaces on the left",
  },
  {
    step: "welcome-3",
    headline: "Everything around the agent",
    text: "Browse and edit files, and open them in viewers. Review diffs and git changes, and use terminals, all in the same window as the conversation.",
    still: welcome3,
    alt: "A chat, a git diff of the changed file and a terminal running the tests in one window, with the changed files listed on the right",
  },
  {
    step: "welcome-4",
    headline: "Your models, your setup",
    text: "Sign in to the model providers you use and choose how much the agent thinks. Add skills and extensions to teach it new things.",
    still: welcome4,
    alt: "Settings, Model Providers: a list of model providers with Anthropic signed in by API key, next to the Skills and Extensions pages",
  },
  {
    step: "welcome-5",
    headline: "Work from anywhere",
    text: "Run the daemon on this machine, on a server you reach over SSH or at a network address. Or connect to one that is already running through a pairing link.",
    still: welcome5,
    alt: "The daemon switcher listing this machine, a daemon at a network address and two SSH hosts",
  },
];

/**
 * The files to try for a screen, best first (D24): the animated image when there is one and the
 * person has not asked for reduced motion, then the still. A file that fails to load is skipped for
 * the next.
 */
export function welcomeImageSources(screen: WelcomeScreen, reducedMotion: boolean): string[] {
  return screen.animated !== undefined && !reducedMotion
    ? [screen.animated, screen.still]
    : [screen.still];
}

// ---------------------------------------------------------------------------------------------
// Keyboard (P16)
// ---------------------------------------------------------------------------------------------

export type WelcomeKeyAction = "previous" | "next" | "primary";

/** What the key was pressed on: a text field, a button or link (which handle Enter), anything else. */
export type WelcomeKeyTarget = "field" | "control" | "other";

export interface WelcomeKeyInput {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/**
 * What a key press does on a welcome screen: Alt+Left goes back; ←/→ move between the screens and
 * Enter activates the primary button, none of them in a text field; Enter is left to a focused
 * button or link.
 */
export function welcomeKeyAction(
  input: WelcomeKeyInput,
  target: WelcomeKeyTarget,
): WelcomeKeyAction | null {
  if (target === "field" || input.ctrlKey || input.metaKey || input.shiftKey) return null;
  if (input.altKey) return input.key === "ArrowLeft" ? "previous" : null;
  if (input.key === "ArrowLeft") return "previous";
  if (input.key === "ArrowRight") return "next";
  if (input.key === "Enter" && target === "other") return "primary";
  return null;
}
