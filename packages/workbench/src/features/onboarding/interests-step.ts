/**
 * The research-interests step's decisions (`swe/features/desktop-onboarding.md` § Addition 2026-12-15
 * R2–R8; `swe/features/skill-categories.md` K1, K11, K13, K22), as pure functions: whether the step is
 * entered, what it waits for, which categories it lists, the checkbox model (ticks, Select all, the
 * count), the requests Continue sends and the outcome those requests' answers make. The component and
 * the eligibility hook bind them. No React.
 *
 * The step knows packs, packages and categories only: it names no package and no command.
 */

import { type PiPackageInfo, type SkillsListResponse } from "@av-pi-studio/protocol";
import { type InterestsOutcome, type OnboardingState, personaPlan } from "./onboarding-flow.js";
import { type PackRequestView, packWait } from "./summary-step.js";

// ---------------------------------------------------------------------------------------------
// Eligibility (R2)
// ---------------------------------------------------------------------------------------------

/** What R2 reads besides the flow: the connection's `server_info.features.skillCategories`. */
export interface InterestsEligibilityInput {
  flow: OnboardingState;
  skillCategories: boolean;
}

/**
 * R2: the persona's plan adds packs, the onboarding's daemon is connected (never after the exit: a D26
 * hand-over is not a connection) and it advertises `skillCategories`.
 */
export function interestsEligible({ flow, skillCategories }: InterestsEligibilityInput): boolean {
  return (
    personaPlan(flow.persona).packsAdded.length > 0 &&
    flow.exit === null &&
    flow.daemon.phase === "connecting" &&
    flow.daemon.outcome.status === "connected" &&
    skillCategories
  );
}

/**
 * The `interestsEligibility` answer to dispatch now, or `null` when there is nothing to send: the flow
 * already holds the answer, or it is past the provider step (which is where the answer is used; a
 * connection that drops during the interests step does not take the step away, R10).
 */
export function interestsEligibilityToSend(input: InterestsEligibilityInput): boolean | null {
  const { flow } = input;
  if (flow.step !== "daemon" && flow.step !== "provider") return null;
  const eligible = interestsEligible(input);
  return eligible === flow.interests.eligible ? null : eligible;
}

// ---------------------------------------------------------------------------------------------
// The wait (R3, R4)
// ---------------------------------------------------------------------------------------------

/** What the step does before it lists anything. */
export type InterestsPlan =
  /** The pack is installing (R3): the wait, with no buttons. */
  | { kind: "installing"; text: string }
  /** The pack did not install (R4): dispatch `interestsEnded` with `unavailable`. */
  | { kind: "unavailable" }
  /** The pack is installed: read `listSkills()` once. */
  | { kind: "ready" };

const INSTALLING_TEXT = "Installing science tools…";

/** The step's plan from the persona's pack request. */
export function interestsPlan(request: PackRequestView): InterestsPlan {
  switch (packWait(request)) {
    case "installing":
      return { kind: "installing", text: INSTALLING_TEXT };
    case "failed":
      return { kind: "unavailable" };
    case "ready":
      return { kind: "ready" };
  }
}

// ---------------------------------------------------------------------------------------------
// What it lists (R5)
// ---------------------------------------------------------------------------------------------

/**
 * The identities of the packages the persona's pack installed, from the pack request's answer (a set
 * and a list answer both carry `packs[].packages[].identity`). Empty before an answer, for a rejected
 * request and for a pack the answer does not show.
 */
export function packIdentities(request: PackRequestView): string[] {
  const { pack, response } = request;
  if (pack === null || response === undefined || response instanceof Error) return [];
  return response.packs.find((p) => p.id === pack)?.packages.map((entry) => entry.identity) ?? [];
}

/** One category of a package. */
export interface InterestsCategory {
  /** Unique over the step: the package and the category id (two packages may share an id). */
  key: string;
  id: string;
  label: string;
  /** On whatever the user does: no switch to set, not counted, never sent. */
  always: boolean;
  /** The catalog's suggestion: the tick of a package nobody has chosen for yet. */
  default: boolean;
  /** Its state on the daemon now: the tick of a package somebody has chosen for (K22). */
  enabled: boolean;
}

/** One package's categories, in catalog order. */
export interface InterestsGroup {
  /** As `listSkills()` names it; what `setSkillCategories` takes. */
  source: string;
  /** The catalog's `setup` text (K13). */
  setup: string | undefined;
  categories: InterestsCategory[];
}

function groupOf(pkg: PiPackageInfo): InterestsGroup | null {
  if (!pkg.enabled) return null;
  const categories = pkg.skillCategories?.categories ?? [];
  if (!categories.some((category) => !category.always)) return null;
  return {
    source: pkg.source,
    setup: pkg.skillCategories?.setup,
    categories: categories.map((category) => ({
      key: `${pkg.source}\u0000${category.id}`,
      id: category.id,
      label: category.label,
      always: category.always,
      default: category.default,
      enabled: category.enabled,
    })),
  };
}

/**
 * R5: the packages of the persona's packs (`identities`) that are not switched off (K22) and carry
 * categories with at least one that is not `always`, package after package, categories in catalog
 * order, every one of them (K11). Empty when there is none: the step ends as `skipped`.
 */
export function categoriesFor(
  identities: readonly string[],
  skillsList: Pick<SkillsListResponse, "packages">,
): InterestsGroup[] {
  const groups: InterestsGroup[] = [];
  for (const pkg of skillsList.packages) {
    if (!identities.includes(pkg.identity)) continue;
    const group = groupOf(pkg);
    if (group !== null) groups.push(group);
  }
  return groups;
}

// ---------------------------------------------------------------------------------------------
// The checkboxes (R6)
// ---------------------------------------------------------------------------------------------

/** The ticked categories, by `InterestsCategory.key`. Categories that are `always` are never in it. */
export type InterestsTicks = ReadonlySet<string>;

/** The categories with a switch: the ones the user can tick. */
function choices(groups: readonly InterestsGroup[]): InterestsCategory[] {
  return groups.flatMap((group) => group.categories.filter((category) => !category.always));
}

/**
 * R6, K22: per package, the categories' current states when any of them is off (a choice was already
 * made on the daemon: a second desktop or a reinstall must not overwrite it), else each `default`
 * (all on is how an untouched package reads).
 */
export function initialTicks(groups: readonly InterestsGroup[]): InterestsTicks {
  const ticks = new Set<string>();
  for (const group of groups) {
    const switched = group.categories.filter((category) => !category.always);
    const chosen = switched.some((category) => !category.enabled);
    for (const category of switched) {
      if (chosen ? category.enabled : category.default) ticks.add(category.key);
    }
  }
  return ticks;
}

/** The ticks with `key` flipped. */
export function toggleCategory(ticks: InterestsTicks, key: string): InterestsTicks {
  const next = new Set(ticks);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** Select all's state: checked when every category is ticked, unchecked when none is, mixed otherwise. */
export type SelectAllState = "checked" | "unchecked" | "mixed";

export function selectAllState(
  groups: readonly InterestsGroup[],
  ticks: InterestsTicks,
): SelectAllState {
  const all = choices(groups);
  const ticked = all.filter((category) => ticks.has(category.key)).length;
  if (ticked === 0) return "unchecked";
  return ticked === all.length ? "checked" : "mixed";
}

/** Select all pressed: everything ticked, except when everything already is (then nothing). */
export function toggleAll(
  groups: readonly InterestsGroup[],
  ticks: InterestsTicks,
): InterestsTicks {
  return selectAllState(groups, ticks) === "checked"
    ? new Set()
    : new Set(choices(groups).map((category) => category.key));
}

/** "<n> selected": how many categories with a switch are ticked. */
export function selectedText(groups: readonly InterestsGroup[], ticks: InterestsTicks): string {
  const count = choices(groups).filter((category) => ticks.has(category.key)).length;
  return `${count} selected`;
}

export const INTERESTS_TITLE = "Your research interests";
export const INTERESTS_QUESTION = "Which areas are relevant to your research?";

/** R6's subtitle; `appTitle` is the persona's (`app-name.ts`). */
export function interestsSubtitle(appTitle: string): string {
  return `${appTitle} turns on the skills of the areas you select. You can change this anytime in Settings → Skills.`;
}

/** Continue's label (R7): "Saving…" while the requests run. */
export function interestsContinueLabel(saving: boolean): string {
  return saving ? "Saving…" : "Continue";
}

// ---------------------------------------------------------------------------------------------
// Continue (R7, R8)
// ---------------------------------------------------------------------------------------------

/** The arguments of one `setSkillCategories(source, enabled)` call. */
export interface CategoriesRequest {
  source: string;
  enabled: Record<string, boolean>;
}

/** R7: one request per package, naming every category that is not `always` with its tick. */
export function requestsFor(
  groups: readonly InterestsGroup[],
  ticks: InterestsTicks,
): CategoriesRequest[] {
  return groups.map((group) => ({
    source: group.source,
    enabled: Object.fromEntries(
      group.categories
        .filter((category) => !category.always)
        .map((category) => [category.id, ticks.has(category.key)]),
    ),
  }));
}

/**
 * R8: what Continue ended with, from the answer of each request in `requestsFor`'s order: `true` for
 * `{ok:true}`, `false` for `{ok:false}` or a rejection. `saved` only when every request is `ok`; nothing
 * ticked is a valid `saved` with no labels. `setup` is the first catalog's that has one.
 */
export function interestsOutcome(
  groups: readonly InterestsGroup[],
  ticks: InterestsTicks,
  answers: readonly boolean[],
): InterestsOutcome {
  const setup = groups.find((group) => group.setup !== undefined)?.setup;
  if (!answers.every((ok) => ok)) return { kind: "save_failed", setup };
  const labels = choices(groups)
    .filter((category) => ticks.has(category.key))
    .map((category) => category.label);
  const alwaysLabels = groups
    .flatMap((group) => group.categories.filter((category) => category.always))
    .map((category) => category.label);
  return { kind: "saved", labels, alwaysLabels: [...new Set(alwaysLabels)], setup };
}
