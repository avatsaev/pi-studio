import { describe, expect, it } from "vitest";

import {
  assertChoiceDisabled,
  assertForcedOnboarding,
  assertTourItem,
  clickStepButton,
  LOCAL_CHOICE_SELECTOR,
  ROUTE_TO_DAEMON,
  stepButtons,
  stepSelector,
  stepToDaemon,
  TOUR_ID,
} from "./onboarding-checks.mjs";

const menus = (enabled) => [
  { label: "Daemons", items: [] },
  { label: "Help", items: [{ id: "update.check", label: "Check for Updates…", enabled: true }, { id: TOUR_ID, label: "Show the Welcome Tour", enabled }] },
];

describe("selectors", () => {
  it("name the step root, its buttons and the local card by data attributes", () => {
    expect(stepSelector("welcome-1")).toBe('[data-onboarding-step="welcome-1"]');
    expect(stepButtons("persona")).toBe('[data-onboarding-step="persona"] button');
    expect(LOCAL_CHOICE_SELECTOR).toBe('[data-onboarding-step="daemon"] [data-onboarding-choice="local"]');
  });

  it("route from welcome-1 to the daemon step through the persona", () => {
    expect(ROUTE_TO_DAEMON.map((move) => move.step)).toEqual(["welcome-1", "persona"]);
  });
});

describe("assertChoiceDisabled", () => {
  it("accepts a disabled button or an aria-disabled card", () => {
    expect(assertChoiceDisabled({ disabled: true, ariaDisabled: null }, "x").disabled).toBe(true);
    expect(assertChoiceDisabled({ disabled: false, ariaDisabled: "true" }, "x").ariaDisabled).toBe("true");
  });

  it("rejects an enabled or a missing card", () => {
    expect(() => assertChoiceDisabled({ disabled: false, ariaDisabled: "false" }, "This machine")).toThrow(/enabled/);
    expect(() => assertChoiceDisabled({ disabled: false, ariaDisabled: null }, "This machine")).toThrow(/enabled/);
    expect(() => assertChoiceDisabled(null, "This machine")).toThrow(/no such card/);
  });
});

describe("assertForcedOnboarding", () => {
  it("wants stage new and forced", () => {
    expect(assertForcedOnboarding({ stage: "new", forced: true }).stage).toBe("new");
    expect(() => assertForcedOnboarding({ stage: "done", forced: true })).toThrow(/stage/);
    expect(() => assertForcedOnboarding({ stage: "new", forced: false })).toThrow(/forced/);
    expect(() => assertForcedOnboarding(undefined)).toThrow(/no onboarding/);
  });
});

describe("assertTourItem", () => {
  it("finds the disabled tour item in the Help menu", () => {
    expect(assertTourItem(menus(false)).label).toBe("Show the Welcome Tour");
  });

  it("rejects an enabled item, a missing item and a missing menu", () => {
    expect(() => assertTourItem(menus(true))).toThrow(/enabled/);
    expect(() => assertTourItem([{ label: "Help", items: [] }])).toThrow(/no onboarding.tour/);
    expect(() => assertTourItem([{ label: "Daemons", items: [] }])).toThrow(/no "Help" menu/);
    expect(() => assertTourItem(undefined)).toThrow(/no menus/);
  });
});

describe("driving the steps", () => {
  /** A page that shows the step in `shown` and moves on when its button is clicked. */
  function fakeSession() {
    const order = ["welcome-1", "persona", "daemon"];
    const clicks = [];
    const state = { index: 0 };
    return {
      clicks,
      findAll: async (selector) => (selector === stepSelector(order[state.index]) ? ["root"] : []),
      findByText: async (selector, text) => (selector === stepButtons(order[state.index]) ? `${selector}|${text}` : null),
      click: async (element) => {
        clicks.push(element);
        state.index += 1;
      },
    };
  }

  it("clicks the named button of the step", async () => {
    const session = fakeSession();
    await clickStepButton(session, "welcome-1", "Skip intro");
    expect(session.clicks).toEqual([`${stepButtons("welcome-1")}|Skip intro`]);
  });

  it("clicks Skip intro and Continue to reach the daemon step", async () => {
    const session = fakeSession();
    await stepToDaemon(session);
    expect(session.clicks).toEqual([`${stepButtons("welcome-1")}|Skip intro`, `${stepButtons("persona")}|Continue`]);
  });
});
