import { selectEntries } from "./curated-packs.js";
import type { CuratedPackCatalog } from "./curated-packs.js";
import type { PiHomeState } from "./extensions-state.js";
import { identityOf } from "./pi-source.js";

/**
 * The pure sync planner: a single three-way merge over the manifest, the state file, and pi's live
 * `settings.json` (swe/features/preinstalled-extensions.md § Planner). No filesystem, no process,
 * no clock — this is the one code path behind both "what sync would do" (task 005's executor) and
 * "what we report" (a future `extensions list`, run in dry-run mode), so the two can never drift.
 *
 * The load-bearing rule (tenet 1): sync's only action is installing an identity it has never
 * successfully installed before **and** that isn't already present in `settings.json` under any
 * form — the latter matters because pi's own `pi install` matches an existing entry by
 * version-insensitive identity and rewrites it in place (see `findByIdentity` below), so
 * installing over an entry the user already added themselves — pinned, filtered, or otherwise —
 * would silently destroy it. Once an identity enters `offered`, or is found already present before
 * ever being offered, no future plan ever contains an action for it again — `user_removed`/
 * `user_modified` are terminal, reporting-only statuses. The one edit that is not "theirs": an
 * object entry whose only filter key is `skills` (what Settings → Skills writes for a curated
 * package) still reads `installed`, so Remove pack uninstalls it; any other key, or a repinned
 * source, is `user_modified`.
 */

export type EntryStatus =
  | "installed"
  | "pending"
  | "failed"
  | "user_removed"
  | "user_modified"
  | "deprecated"
  | "not_selected"
  | "left_installed";

export interface PlannedEntry {
  identity: string;
  pack: string;
  source: string;
  addedIn: string;
  deprecated?: boolean;
  status: EntryStatus;
}

export interface SyncPlan {
  /** Installs, in manifest order. */
  actions: { identity: string; pack: string; source: string }[];
  /** Every selected entry, including no-action ones. */
  entries: PlannedEntry[];
}

/** A `PlannedEntry` with its last recorded failure attached, when one exists — shared by
 *  `ExtensionsService.describe()` (the daemon path) and the CLI's `extensions list --local`
 *  (sprint-057/task-005), so the two report identical data from the same state, never a
 *  hand-rolled second derivation. */
export interface DescribedEntry extends PlannedEntry {
  lastError?: { at: string; attempts: number; reason: string; message: string };
}

/** Attaches each entry's `state.failures[identity]`, when present, as `lastError` — one snapshot,
 *  one shape, never a second `loadExtensionsState` read by a caller (that would risk interleaving
 *  with the mutex-guarded sync writing the same file on the daemon path). */
export function attachLastErrors(
  entries: readonly PlannedEntry[],
  state: PiHomeState | "unreadable",
): DescribedEntry[] {
  const failures = state === "unreadable" ? {} : state.failures;
  return entries.map((entry) => {
    const failure = failures[entry.identity];
    return failure
      ? {
          ...entry,
          lastError: {
            at: failure.at,
            attempts: failure.attempts,
            reason: failure.reason,
            message: failure.message,
          },
        }
      : entry;
  });
}

/** Pi's own rule (`getPackageSourceString`, package-manager.js): a settings package entry is
 *  either the source string itself, or an object carrying it under `.source` (the user's own
 *  per-package filter form). */
function packageSourceString(entry: unknown): string | undefined {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && "source" in entry && typeof entry.source === "string") {
    return entry.source;
  }
  return undefined;
}

/** Find the settings entry matching `identity`, string or object form, without ever touching
 *  entries that don't belong to us (unparseable/local-path entries are simply skipped). */
function findByIdentity(
  settingsPackages: readonly unknown[],
  identity: string,
): { hasNonSkillsKey: boolean; sourceString: string } | undefined {
  for (const raw of settingsPackages) {
    const sourceString = packageSourceString(raw);
    if (sourceString === undefined) continue;
    try {
      if (identityOf(sourceString) === identity) {
        const hasNonSkillsKey =
          typeof raw !== "string" &&
          Object.keys(raw as Record<string, unknown>).some((k) => k !== "source" && k !== "skills");
        return { hasNonSkillsKey, sourceString };
      }
    } catch {
      continue; // Not an npm:/git: spec we understand — not one of ours, never examined.
    }
  }
  return undefined;
}

/** Whether `identity` is in pi's `settings.json` under any form (string, object, pinned). */
export function settingsHasIdentity(
  settingsPackages: readonly unknown[],
  identity: string,
): boolean {
  return findByIdentity(settingsPackages, identity) !== undefined;
}

/** The status of an identity Pi Studio has offered, read against pi's live `settings.json`: the
 *  one rule both {@link planSync} and {@link planRemovals} apply. */
function offeredStatus(
  offered: PiHomeState["offered"][string],
  settingsPackages: readonly unknown[],
  identity: string,
): "installed" | "user_removed" | "user_modified" {
  const match = findByIdentity(settingsPackages, identity);
  if (!match) return "user_removed"; // Offered, absent from settings — a `pi remove` sticks forever.
  if (match.hasNonSkillsKey || match.sourceString !== offered.installedSpec) {
    return "user_modified"; // Any edit — repin, any filter besides `skills` — permanently theirs.
  }
  return "installed";
}

export function planSync(input: {
  catalog: CuratedPackCatalog;
  /** Selected slugs; `core` is implicit (added by `selectEntries`). */
  packs: readonly string[];
  /** Per-pi-home slice, or the corrupt-state fail-safe sentinel. */
  state: PiHomeState | "unreadable";
  /** Pi's live `settings.json` `packages` array — string or object entries. */
  settingsPackages: readonly unknown[];
}): SyncPlan {
  const { catalog, packs, state, settingsPackages } = input;
  const { entries: selected } = selectEntries(catalog, packs);

  const actions: SyncPlan["actions"] = [];
  const entries: PlannedEntry[] = [];

  for (const { pack, entry } of selected) {
    const identity = identityOf(entry.source);
    const base = { identity, pack, source: entry.source, addedIn: entry.addedIn };

    if (entry.deprecated) {
      entries.push({ ...base, deprecated: true, status: "deprecated" });
      continue; // Tombstone: no action, ever — checked first, ahead of any offered/failure lookup.
    }

    if (state === "unreadable") {
      // Fail-safe: plan zero actions. Statuses are unreliable in this mode by design — report as
      // if everything were already offered (wrong-and-quiet), never as "pending" (which would
      // wrongly imply the next sync retries it).
      entries.push({ ...base, status: "installed" });
      continue;
    }

    const offered = state.offered[identity];
    if (!offered) {
      // Never install over an entry the user already has, even one Pi-Studio never offered: pi's
      // own `addSourceToSettings` matches by version-insensitive identity and rewrites an existing
      // entry in place (package-manager.js's `packageSourcesMatch`/`getSourceMatchKeyForSettings`),
      // so `pi install npm:<name>` against a user's own `npm:<name>@1.2.3` would silently destroy
      // their pin. Adopt it as theirs instead of installing over it — tenet 1, no exceptions for
      // "we never touched this one yet".
      const preexisting = findByIdentity(settingsPackages, identity);
      if (preexisting) {
        entries.push({ ...base, status: "user_modified" });
        continue;
      }
      actions.push({ identity, pack, source: entry.source });
      const failed = Boolean(state.failures[identity]);
      entries.push({ ...base, status: failed ? "failed" : "pending" });
      continue;
    }

    const status = offeredStatus(offered, settingsPackages, identity);
    entries.push({ ...base, status });
  }

  return { actions, entries };
}

/** Entries of every catalog pack that is neither selected nor `core`, in catalog order: no plan,
 *  no action — only whether the identity is still in Pi's `settings.json` (`left_installed`) or
 *  not (`not_selected`). Read-only by construction; removal is the sync's business. */
export function describeUnselected(input: {
  catalog: CuratedPackCatalog;
  packs: readonly string[];
  settingsPackages: readonly unknown[];
}): PlannedEntry[] {
  const { catalog, packs, settingsPackages } = input;
  const selectedSlugs = new Set(["core", ...packs]);
  const entries: PlannedEntry[] = [];
  for (const [pack, { packages: curated }] of Object.entries(catalog)) {
    if (selectedSlugs.has(pack)) continue;
    for (const entry of curated) {
      const identity = identityOf(entry.source);
      entries.push({
        identity,
        pack,
        source: entry.source,
        addedIn: entry.addedIn,
        ...(entry.deprecated ? { deprecated: true } : {}),
        status: findByIdentity(settingsPackages, identity) ? "left_installed" : "not_selected",
      });
    }
  }
  return entries;
}

/** What a sync has to do for the packs an explicit selection dropped (E4/E5 of
 *  features/extension-packs-settings.md). Pure data: the executor spawns and persists. */
export interface RemovalPlan {
  /** Entries Pi Studio installed and the person left unchanged: `pi remove <spec>`, in catalog
   *  order. `spec` is the `installedSpec` pi was given, byte for byte. */
  removals: { identity: string; pack: string; source: string; spec: string }[];
  /** Entries present but not as Pi Studio installed them: left alone and named in the report. */
  kept: { identity: string; pack: string; source: string }[];
  /** Every dropped identity that is not in `removals` (kept, never offered, already removed by
   *  hand, ...): its `offered`/`failures` records are deleted, so selecting the pack again
   *  installs anew (a kept entry is then the person's own, as one they installed themselves). A
   *  `removals` identity is never here: a successful remove deletes its own records, a failed one
   *  keeps `offered`. */
  forget: string[];
}

/**
 * The removal half of a selection sync. For every non-deprecated entry of a dropped pack, with the
 * status {@link planSync} gives an offered identity: `installed` → remove; `user_modified` (or
 * present but never offered) → kept; every entry that is not removed → forget. `core` and unknown slugs have no
 * dropped entries here, and a deprecated entry is a tombstone — its install is left untouched
 * (`CuratedEntry.deprecated`), records included.
 */
export function planRemovals(input: {
  catalog: CuratedPackCatalog;
  /** Slugs dropped by the selection; `core` and unknown slugs are ignored. */
  dropped: readonly string[];
  state: PiHomeState;
  settingsPackages: readonly unknown[];
}): RemovalPlan {
  const { catalog, dropped, state, settingsPackages } = input;
  const plan: RemovalPlan = { removals: [], kept: [], forget: [] };
  for (const slug of new Set(dropped)) {
    if (slug === "core" || !Object.hasOwn(catalog, slug)) continue;
    for (const entry of catalog[slug]?.packages ?? []) {
      if (entry.deprecated) continue;
      const identity = identityOf(entry.source);
      const offered = state.offered[identity];
      // `planSync`'s own statuses: an offered identity is read against its `installedSpec`; one
      // never offered but present in settings.json is the person's own (`user_modified`).
      const status = offered ? offeredStatus(offered, settingsPackages, identity) : undefined;
      if (offered && status === "installed") {
        plan.removals.push({
          identity,
          pack: slug,
          source: entry.source,
          spec: offered.installedSpec,
        });
        continue; // its records go with a successful remove; a failed one keeps `offered`
      }
      if (
        status === "user_modified" ||
        (!offered && settingsHasIdentity(settingsPackages, identity))
      ) {
        plan.kept.push({ identity, pack: slug, source: entry.source });
      }
      plan.forget.push(identity);
    }
  }
  return plan;
}
