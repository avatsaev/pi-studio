// The first-run onboarding on a runner (`swe/features/desktop-onboarding.md` O8, O13–O15, P8). Every
// other check starts the app with `--config-dir` (and `--control`), which shows no onboarding; one launch
// per runner passes `--onboarding` to prove that the forced path shows it. The decisions (selectors,
// what a step must show, what the menu model must hold) are here and tested; `macos.mjs` and
// `windows.mjs` do the launching.
//
// Contract with the page (`packages/workbench/src/features/onboarding`): each step's root carries
// `data-onboarding-step`; the daemon step's cards carry `data-onboarding-choice="local" | "ssh" |
// "direct" | "relay"`, and a card that cannot be chosen is `disabled` or `aria-disabled="true"`.

import { waitFor } from "./wait.mjs";

/** Shows the onboarding in a scripted run (`--control` or `--config-dir` alone skip it). One `--flag` argument. */
export const ONBOARDING_ARG = "--onboarding";

/** The id of "Show the Welcome Tour" in the Help menu (`crates/shell/src/menus.rs` `TOUR_ID`). */
export const TOUR_ID = "onboarding.tour";

/** The steps clicked through from the first welcome screen to the daemon step: the step on show and the button that leaves it. */
export const ROUTE_TO_DAEMON = [
  { step: "welcome-1", button: "Skip intro" },
  { step: "persona", button: "Continue" },
];

/** The root of one onboarding step. */
export const stepSelector = (step) => `[data-onboarding-step="${step}"]`;

/** The buttons inside one step's root. */
export const stepButtons = (step) => `${stepSelector(step)} button`;

/** The daemon step's "This machine" card. */
export const LOCAL_CHOICE_SELECTOR = `${stepSelector("daemon")} [data-onboarding-choice="local"]`;

/** Reads the card at `selector`: null when there is none, else whether it is disabled by attribute or by `aria-disabled`. */
export const READ_CHOICE_SCRIPT = `
  const el = document.querySelector(arguments[0]);
  if (!el) return null;
  return { disabled: el.disabled === true, ariaDisabled: el.getAttribute("aria-disabled"), text: el.textContent.trim() };`;

/** Whether a card state read by [`READ_CHOICE_SCRIPT`] is disabled. Throws a readable error for a missing card. */
export function assertChoiceDisabled(state, what) {
  if (state === null || state === undefined) throw new Error(`${what}: no such card on the daemon step`);
  if (state.disabled !== true && state.ariaDisabled !== "true") {
    throw new Error(`${what} is enabled (disabled=${state.disabled}, aria-disabled=${JSON.stringify(state.ariaDisabled)}), expected disabled`);
  }
  return state;
}

/** `ui.inspect.onboarding` of a run started with `--onboarding` on a new folder: stage `new`, forced. */
export function assertForcedOnboarding(onboarding) {
  if (onboarding === null || typeof onboarding !== "object") throw new Error(`ui.inspect has no onboarding part (got ${JSON.stringify(onboarding)})`);
  if (onboarding.forced !== true) throw new Error(`ui.inspect.onboarding.forced is ${JSON.stringify(onboarding.forced)}, expected true`);
  if (onboarding.stage !== "new") throw new Error(`ui.inspect.onboarding.stage is ${JSON.stringify(onboarding.stage)}, expected "new" (a new folder)`);
  return onboarding;
}

/**
 * The Help menu's "Show the Welcome Tour" in `ui.inspect.menus`, which must exist and, while the onboarding is
 * open, be disabled (O7). Returns the item.
 */
export function assertTourItem(menus) {
  if (!Array.isArray(menus)) throw new Error("ui.inspect has no menus");
  const help = menus.find((menu) => menu.label === "Help");
  if (!help) throw new Error(`no "Help" menu in ${JSON.stringify(menus.map((menu) => menu.label))}`);
  const item = help.items.find((candidate) => candidate.id === TOUR_ID);
  if (!item) throw new Error(`the Help menu has no ${TOUR_ID} item (it holds ${JSON.stringify(help.items.map((candidate) => candidate.id))})`);
  if (item.enabled !== false) throw new Error(`"${item.label}" is enabled while the onboarding is open, expected disabled`);
  return item;
}

/** Wait until the page shows the root of `step`. */
export function waitForStep(session, step, timeoutMs = 30_000) {
  return waitFor(`the onboarding's "${step}" step`, async () => ((await session.findAll(stepSelector(step))).length > 0 ? true : null), { timeoutMs, intervalMs: 300 });
}

/** Click the button of `step` whose text contains `text`. */
export async function clickStepButton(session, step, text) {
  const button = await waitFor(`"${text}" on the "${step}" step`, () => session.findByText(stepButtons(step), text), { timeoutMs: 15_000, intervalMs: 300 });
  await session.click(button);
}

/** Click through the welcome screens and the persona to the daemon step. */
export async function stepToDaemon(session) {
  for (const { step, button } of ROUTE_TO_DAEMON) {
    await waitForStep(session, step);
    await clickStepButton(session, step, button);
  }
  await waitForStep(session, "daemon");
}

/** The "This machine" card's state, once the daemon step shows it. */
export function readLocalChoice(session) {
  return waitFor("the \"This machine\" card", async () => session.execute(READ_CHOICE_SCRIPT, [LOCAL_CHOICE_SELECTOR]), { timeoutMs: 15_000, intervalMs: 300 });
}
