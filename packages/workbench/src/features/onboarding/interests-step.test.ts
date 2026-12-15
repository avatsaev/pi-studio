import {
  type ExtensionPacksListResponse,
  type ExtensionPacksSetResponse,
  type PiPackageInfo,
} from "@av-pi-studio/protocol";
import { describe, expect, it } from "vitest";
import {
  type InterestsGroup,
  INTERESTS_QUESTION,
  INTERESTS_TITLE,
  categoriesFor,
  initialTicks,
  interestsContinueLabel,
  interestsEligibilityToSend,
  interestsEligible,
  interestsOutcome,
  interestsPlan,
  interestsSubtitle,
  packIdentities,
  requestsFor,
  selectAllState,
  selectedText,
  toggleAll,
  toggleCategory,
  type InterestsEligibilityInput,
} from "./interests-step.js";
import {
  type OnboardingState,
  type OnboardingStep,
  initialOnboardingState,
} from "./onboarding-flow.js";
import { type PackRequestView } from "./summary-step.js";

function flowAt(step: OnboardingStep, over: Partial<OnboardingState> = {}): OnboardingState {
  return {
    ...initialOnboardingState("new"),
    step,
    persona: "scientist",
    daemon: {
      phase: "connecting",
      kind: "local",
      attemptId: null,
      run: 1,
      outcome: { status: "connected" },
    },
    ...over,
  };
}

function input(over: Partial<InterestsEligibilityInput> = {}): InterestsEligibilityInput {
  return { flow: flowAt("provider"), skillCategories: true, ...over };
}

describe("interestsEligible (R2)", () => {
  it("holds for a persona with packs on a connected daemon that advertises skillCategories", () => {
    expect(interestsEligible(input())).toBe(true);
  });

  it("fails for Coding (no packs)", () => {
    expect(interestsEligible(input({ flow: flowAt("provider", { persona: "coding" }) }))).toBe(
      false,
    );
  });

  it("fails without the skillCategories feature", () => {
    expect(interestsEligible(input({ skillCategories: false }))).toBe(false);
  });

  it("fails for a daemon that is not connected, and after the exit (a D26 hand-over)", () => {
    const waiting = flowAt("daemon", {
      daemon: {
        phase: "connecting",
        kind: "local",
        attemptId: null,
        run: 1,
        outcome: { status: "waiting", text: "Connecting" },
      },
    });
    expect(interestsEligible(input({ flow: waiting }))).toBe(false);
    expect(
      interestsEligible(input({ flow: flowAt("daemon", { daemon: { phase: "cards" } }) })),
    ).toBe(false);
    expect(interestsEligible(input({ flow: flowAt("summary", { exit: "handover" }) }))).toBe(false);
  });
});

describe("interestsEligibilityToSend", () => {
  it("sends the answer when it differs from the flow's, on the daemon and provider steps", () => {
    expect(interestsEligibilityToSend(input())).toBe(true);
    expect(interestsEligibilityToSend(input({ flow: flowAt("daemon") }))).toBe(true);
    const held = flowAt("provider", { interests: { eligible: true, outcome: null } });
    expect(interestsEligibilityToSend(input({ flow: held, skillCategories: false }))).toBe(false);
  });

  it("sends nothing when the flow already holds the answer", () => {
    const held = flowAt("provider", { interests: { eligible: true, outcome: null } });
    expect(interestsEligibilityToSend(input({ flow: held }))).toBeNull();
    expect(interestsEligibilityToSend(input({ skillCategories: false }))).toBeNull();
  });

  it("sends nothing once past the provider step: a dropped connection keeps the step (R10)", () => {
    for (const step of ["interests", "summary", "persona"] as const) {
      const flow = flowAt(step, { daemon: { phase: "cards" } });
      expect(interestsEligibilityToSend(input({ flow }))).toBeNull();
    }
  });
});

function listResponse(over: Partial<ExtensionPacksListResponse> = {}): ExtensionPacksListResponse {
  return {
    type: "extension_packs_list_response",
    requestId: "r1",
    autoSync: true,
    selected: ["science"],
    packs: [
      {
        id: "science",
        title: "Science",
        description: "",
        packages: [
          {
            source: "git:github.com/x/tools@v1",
            identity: "git:github.com/x/tools",
            status: "installed",
          },
          { source: "npm:extra", identity: "npm:extra", status: "installed" },
        ],
      },
      {
        id: "other",
        title: "Other",
        description: "",
        packages: [{ source: "npm:other", identity: "npm:other", status: "installed" }],
      },
    ],
    ...over,
  } as ExtensionPacksListResponse;
}

function request(over: Partial<PackRequestView> = {}): PackRequestView {
  return { pack: "science", inFlight: false, response: listResponse(), ...over };
}

describe("interestsPlan (R3, R4)", () => {
  it("waits while the request has not answered or is in flight", () => {
    const waiting = { kind: "installing", text: "Installing science tools…" };
    expect(interestsPlan(request({ response: undefined }))).toEqual(waiting);
    expect(interestsPlan(request({ inFlight: true }))).toEqual(waiting);
    expect(interestsPlan({ pack: null, inFlight: false, response: undefined })).toEqual(waiting);
  });

  it("is unavailable when the install failed: a rejection, ok:false, pending entries, a pack not selected", () => {
    const refused: ExtensionPacksSetResponse = {
      type: "extension_packs_set_response",
      requestId: "r2",
      ok: false,
      error: "unknown pack: science",
      autoSync: true,
      selected: [],
      packs: [],
    };
    const pending = listResponse({
      packs: [
        {
          id: "science",
          title: "Science",
          description: "",
          packages: [{ source: "npm:x", identity: "npm:x", addedIn: "1", status: "pending" }],
        },
      ],
    });
    for (const response of [
      new Error("timed out"),
      refused,
      pending,
      listResponse({ selected: [] }),
    ]) {
      expect(interestsPlan(request({ response }))).toEqual({ kind: "unavailable" });
    }
  });

  it("is ready once the pack is installed", () => {
    expect(interestsPlan(request())).toEqual({ kind: "ready" });
  });
});

describe("packIdentities (R5)", () => {
  it("names the identities of the persona's pack from a list or a set answer", () => {
    const expected = ["git:github.com/x/tools", "npm:extra"];
    expect(packIdentities(request())).toEqual(expected);
    const set = {
      ...listResponse(),
      type: "extension_packs_set_response",
      ok: true,
    } as ExtensionPacksSetResponse;
    expect(packIdentities(request({ response: set }))).toEqual(expected);
  });

  it("is empty before an answer, for a rejection and for a pack the answer lacks", () => {
    expect(packIdentities(request({ response: undefined }))).toEqual([]);
    expect(packIdentities(request({ response: new Error("x") }))).toEqual([]);
    expect(packIdentities(request({ pack: "missing" }))).toEqual([]);
    expect(packIdentities({ pack: null, inFlight: false, response: undefined })).toEqual([]);
  });
});

interface CategorySpec {
  id: string;
  label?: string;
  always?: boolean;
  default?: boolean;
  enabled?: boolean;
}

function pkg(
  source: string,
  identity: string,
  categories: CategorySpec[] | null,
  setup?: string,
): PiPackageInfo {
  return {
    source,
    kind: "git",
    identity,
    pinned: false,
    curated: true,
    filtered: false,
    skillCount: 0,
    enabled: true,
    resources: { extensions: 0, skills: 0, prompts: 0, themes: 0 },
    ...(categories === null
      ? {}
      : {
          skillCategories: {
            ...(setup === undefined ? {} : { setup }),
            categories: categories.map((c) => ({
              id: c.id,
              label: c.label ?? c.id.toUpperCase(),
              always: c.always ?? false,
              default: c.default ?? false,
              enabled: c.enabled ?? true,
              skillCount: 0,
            })),
          },
        }),
  };
}

const TOOLS = pkg(
  "git:github.com/x/tools@v1",
  "git:github.com/x/tools",
  [
    { id: "core", label: "Core", always: true },
    { id: "md", label: "Molecular dynamics", default: true },
    { id: "qm", label: "Quantum chemistry", default: true },
    { id: "mc", label: "Monte Carlo" },
  ],
  "Run the setup",
);

describe("categoriesFor (R5, K11)", () => {
  it("lists every category of the persona's packages in catalog order, always ones included", () => {
    const groups = categoriesFor(["git:github.com/x/tools"], { packages: [TOOLS] });
    expect(groups).toHaveLength(1);
    expect(groups[0]?.source).toBe("git:github.com/x/tools@v1");
    expect(groups[0]?.setup).toBe("Run the setup");
    expect(groups[0]?.categories.map((c) => [c.id, c.label, c.always, c.default])).toEqual([
      ["core", "Core", true, false],
      ["md", "Molecular dynamics", false, true],
      ["qm", "Quantum chemistry", false, true],
      ["mc", "Monte Carlo", false, false],
    ]);
  });

  it("skips packages outside the persona's packs and packages without categories", () => {
    const stranger = pkg("npm:other", "npm:other", [{ id: "a" }]);
    const plain = pkg("npm:extra", "npm:extra", null);
    expect(
      categoriesFor(["git:github.com/x/tools", "npm:extra"], {
        packages: [stranger, plain, TOOLS],
      }).map((g) => g.source),
    ).toEqual(["git:github.com/x/tools@v1"]);
  });

  it("skips a package whose categories are all always on", () => {
    const fixed = pkg("npm:extra", "npm:extra", [{ id: "core", always: true }]);
    expect(categoriesFor(["npm:extra"], { packages: [fixed] })).toEqual([]);
  });

  it("does not list a switched-off package: alone, the step has nothing to list (K22)", () => {
    const off: PiPackageInfo = { ...TOOLS, enabled: false };
    expect(categoriesFor(["git:github.com/x/tools"], { packages: [off] })).toEqual([]);
    const second = pkg("npm:extra", "npm:extra", [{ id: "md" }]);
    expect(
      categoriesFor(["git:github.com/x/tools", "npm:extra"], { packages: [off, second] }).map(
        (g) => g.source,
      ),
    ).toEqual(["npm:extra"]);
  });

  it("is empty with no identities or no packages", () => {
    expect(categoriesFor([], { packages: [TOOLS] })).toEqual([]);
    expect(categoriesFor(["git:github.com/x/tools"], { packages: [] })).toEqual([]);
  });

  it("lists package after package, and keeps same ids of two packages apart", () => {
    const second = pkg("npm:extra", "npm:extra", [{ id: "md", label: "MD two", default: true }]);
    const groups = categoriesFor(["npm:extra", "git:github.com/x/tools"], {
      packages: [TOOLS, second],
    });
    expect(groups.map((g) => g.source)).toEqual(["git:github.com/x/tools@v1", "npm:extra"]);
    const keys = groups.flatMap((g) => g.categories.map((c) => c.key));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

const GROUPS: InterestsGroup[] = categoriesFor(["git:github.com/x/tools"], { packages: [TOOLS] });
const keyOf = (id: string): string => GROUPS[0]!.categories.find((c) => c.id === id)!.key;

describe("the checkboxes (R6)", () => {
  it("starts with each default ticked and never ticks an always category", () => {
    const ticks = initialTicks(GROUPS);
    expect([...ticks].toSorted()).toEqual([keyOf("md"), keyOf("qm")].toSorted());
    expect(ticks.has(keyOf("core"))).toBe(false);
  });

  it("starts from the current states of a package with a category off, per package (K22)", () => {
    const chosen = pkg("npm:chosen", "npm:chosen", [
      { id: "core", always: true },
      { id: "md", default: true, enabled: false },
      { id: "qm", default: true },
      { id: "mc", default: false },
    ]);
    const fresh = pkg("npm:fresh", "npm:fresh", [{ id: "md", default: true }, { id: "mc" }]);
    const groups = categoriesFor(["npm:chosen", "npm:fresh"], { packages: [chosen, fresh] });
    const ticked = groups.flatMap((g) =>
      g.categories.filter((c) => initialTicks(groups).has(c.key)).map((c) => `${g.source}/${c.id}`),
    );
    expect(ticked).toEqual(["npm:chosen/qm", "npm:chosen/mc", "npm:fresh/md"]);
  });

  it("derives Select all: checked when all are ticked, unchecked when none, mixed otherwise", () => {
    expect(selectAllState(GROUPS, initialTicks(GROUPS))).toBe("mixed");
    expect(selectAllState(GROUPS, new Set())).toBe("unchecked");
    expect(selectAllState(GROUPS, new Set([keyOf("md"), keyOf("qm"), keyOf("mc")]))).toBe(
      "checked",
    );
  });

  it("counts only the categories with a switch", () => {
    expect(selectedText(GROUPS, initialTicks(GROUPS))).toBe("2 selected");
    expect(selectedText(GROUPS, new Set())).toBe("0 selected");
    expect(selectedText(GROUPS, toggleAll(GROUPS, new Set()))).toBe("3 selected");
  });

  it("toggles one category without touching the others or the given set", () => {
    const start = initialTicks(GROUPS);
    const on = toggleCategory(start, keyOf("mc"));
    expect(selectAllState(GROUPS, on)).toBe("checked");
    expect(start.has(keyOf("mc"))).toBe(false);
    expect(toggleCategory(on, keyOf("md")).has(keyOf("md"))).toBe(false);
    expect(toggleCategory(on, keyOf("md")).has(keyOf("qm"))).toBe(true);
  });

  it("Select all ticks everything from unchecked or mixed, and clears when checked", () => {
    const all = toggleAll(GROUPS, initialTicks(GROUPS));
    expect(selectAllState(GROUPS, all)).toBe("checked");
    expect(all.has(keyOf("core"))).toBe(false);
    expect(selectAllState(GROUPS, toggleAll(GROUPS, new Set()))).toBe("checked");
    expect(selectAllState(GROUPS, toggleAll(GROUPS, all))).toBe("unchecked");
  });

  it("carries the texts", () => {
    expect(INTERESTS_TITLE).toBe("Your research interests");
    expect(INTERESTS_QUESTION).toBe("Which areas are relevant to your research?");
    expect(interestsSubtitle("MolAgent")).toBe(
      "MolAgent turns on the skills of the areas you select. You can change this anytime in Settings → Skills.",
    );
    expect(interestsContinueLabel(false)).toBe("Continue");
    expect(interestsContinueLabel(true)).toBe("Saving…");
  });
});

describe("requestsFor (R7)", () => {
  it("builds one request per package naming every category that is not always", () => {
    expect(requestsFor(GROUPS, initialTicks(GROUPS))).toEqual([
      {
        source: "git:github.com/x/tools@v1",
        enabled: { md: true, qm: true, mc: false },
      },
    ]);
  });

  it("names unticked categories too, with false", () => {
    expect(requestsFor(GROUPS, new Set())).toEqual([
      { source: "git:github.com/x/tools@v1", enabled: { md: false, qm: false, mc: false } },
    ]);
  });

  it("builds a request for each package", () => {
    const second = pkg("npm:extra", "npm:extra", [{ id: "md", default: true }]);
    const groups = categoriesFor(["git:github.com/x/tools", "npm:extra"], {
      packages: [TOOLS, second],
    });
    const requests = requestsFor(groups, initialTicks(groups));
    expect(requests.map((r) => r.source)).toEqual(["git:github.com/x/tools@v1", "npm:extra"]);
    expect(requests[1]?.enabled).toEqual({ md: true });
  });
});

describe("interestsOutcome (R8)", () => {
  it("is saved with the ticked labels in catalog order once every request is ok", () => {
    expect(interestsOutcome(GROUPS, initialTicks(GROUPS), [true])).toEqual({
      kind: "saved",
      labels: ["Molecular dynamics", "Quantum chemistry"],
      alwaysLabels: ["Core"],
      setup: "Run the setup",
    });
  });

  it("is saved with no labels when nothing is ticked", () => {
    expect(interestsOutcome(GROUPS, new Set(), [true])).toEqual({
      kind: "saved",
      labels: [],
      alwaysLabels: ["Core"],
      setup: "Run the setup",
    });
  });

  it("is save_failed when any request failed, keeping the setup text", () => {
    const second = pkg("npm:extra", "npm:extra", [{ id: "md" }]);
    const groups = categoriesFor(["git:github.com/x/tools", "npm:extra"], {
      packages: [TOOLS, second],
    });
    expect(interestsOutcome(groups, initialTicks(groups), [true, false])).toEqual({
      kind: "save_failed",
      setup: "Run the setup",
    });
    expect(interestsOutcome(GROUPS, initialTicks(GROUPS), [false])).toEqual({
      kind: "save_failed",
      setup: "Run the setup",
    });
  });

  it("has no setup when no catalog has one, and lists an always label once", () => {
    const first = pkg("npm:a", "npm:a", [{ id: "core", label: "Core", always: true }, { id: "x" }]);
    const second = pkg("npm:b", "npm:b", [
      { id: "core", label: "Core", always: true },
      { id: "y" },
    ]);
    const groups = categoriesFor(["npm:a", "npm:b"], { packages: [first, second] });
    expect(interestsOutcome(groups, new Set(), [true, true])).toEqual({
      kind: "saved",
      labels: [],
      alwaysLabels: ["Core"],
      setup: undefined,
    });
  });
});
