# Feature — Skill categories (Settings → Skills by category, research interests in the onboarding)

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [skills-manager.md](skills-manager.md) (Settings → Skills, toggles),
> [../architecture/pi-resource-management.md](../architecture/pi-resource-management.md) (`skills_*` wire,
> `ResourceService`, `toggle-patterns.ts`, Pi filter ground truth),
> [extension-packs-settings.md](extension-packs-settings.md) (the `science` pack, the planner's statuses, Remove pack),
> [desktop-onboarding.md](desktop-onboarding.md) § Addition 2026-12-15 (the research-interests step, the summary, the
> workspace screen), [preinstalled-extensions.md](preinstalled-extensions.md) (the curated sync planner)
> Status: **built 2026-12-15 (sprints 193–197)**: daemon, pi-molagent (unmerged branch), Settings → Skills, onboarding, docs and changelog fragments; all gates green (see sprint 197). Open: acceptance 3, 7 and 8 and the desktop app itself were not seen live (see the results file). Live results: `packages/server/docs/skill-categories-live-results.md`.
> **Review 2026-12-15 (K17–K23), planned in sprints 198–200**: folder contract, one write lock, explicit start reconcile, lighter reads, package-off and onboarding-seeding fixes.
> Source: the PM's change request "MolAgent onboarding and skill categories" and its background document (2026-12-14,
> copied to [../notes/molagent-onboarding-skill-categories-pm.md](../notes/molagent-onboarding-skill-categories-pm.md)),
> reviewed with the owner on 2026-12-15: K1–K16 below are the request as kept, changed or completed in that review;
> where they differ, this spec wins.
> **Compatibility is not a concern** (owner, 2026-11-22): no fallbacks for older clients beyond the feature flag.

## Purpose

A Pi package can group its skills into **categories**, each with one on/off switch. Pi Studio shows the
categories in Settings → Skills and lets the onboarding ask a scientist which research areas matter to them. A
category that is off hides all its skills from new agent sessions, including skills a later update adds to it.
Every skill stays on disk; a switch only decides which skills Pi loads.

The first package to declare categories is pi-molagent (the `science` pack). Its chat-style
`/molagent:onboarding` and its "work profile" go away; the categories replace them.

## Product decisions

| # | Decision | Origin |
|---|----------|--------|
| K1 | **Loose coupling.** Categories are a generic contract any Pi package can declare. No code path in the daemon or the workbench names pi-molagent, tests its source, or runs one of its commands. pi-molagent knows nothing of Pi Studio beyond one declarative `package.json` key (K2); its code never reads that key | Owner, 2026-12-15 |
| K2 | A package declares its catalog with `"piStudio": {"skillCategories": "<file>"}` in its `package.json` (outside Pi's own `pi` block). No key, no categories; the daemon never probes for a file name | Owner chose the explicit key over a fixed `catalog.json` probe, 2026-12-15 |
| K3 | The catalog's contract is § Package contract; `catalog.json` is the only source of the list, labels, order and defaults. Pi Studio hardcodes none | PM |
| K4 | A category that is off is **one Pi filter rule per folder of the category** in the package's `skills` filter of Pi's `settings.json`: `!<folder>/**`. No Pi Studio state file. Only `skills` is ever written; `extensions`, `prompts`, `themes` are never touched | PM; rule form proven in s193/t001 |
| K5 | A category's state is derived from the filter: **on** when none of its folders has its rule, **off** otherwise. A category that is newly added by an update has no rule, so it **starts on**, whatever its `default` says. A folder newly added to a category that is off gets its rule from the reconcile (§ Reconcile) | Owner accepted "new means on", 2026-12-15 |
| K6 | Turning a category off **drops the per-skill `+<path>` entries** under its folders (Pi's `+` overrides a `!` exclusion). `-<path>` entries stay, so the user's per-skill offs come back when the category is turned on again | Review, from Pi's `applyPatterns` |
| K7 | The `skills` array is **never written empty** (`[]` means "no skills at all" in Pi). An empty array is removed; an entry with no filter array left collapses to the bare source string | Review |
| K8 | **No "Changed by you" for skill switches.** The curated planner reads an entry whose source still equals the installed spec and whose only filter is `skills` as `installed`. Consequences: Settings → Extensions shows "Installed", Remove pack uninstalls the package again (as its confirmation says) and the switches go with it | PM must-fix; fix chosen in review |
| K9 | The Settings → Skills popup "Pi-Studio will stop managing this package's updates." is **removed** (skills-manager D24 superseded): its text was wrong (`pi update --extensions` updates every unpinned package) and K8 removes the status it warned about | PM must-fix |
| K10 | Behind a new feature flag **`skillCategories`**. A daemon without it: Settings → Skills shows today's flat list and the onboarding skips the step. A package with no or an invalid catalog: the flat list for that package | PM |
| K11 | The onboarding keeps the PM's "Choose your workspace" wording, and shows **every** category of the catalog, empty ones included, without skill counts | Owner, 2026-12-15 |
| K12 | Per-skill switches inside a category that is on work as today. A per-skill switch for a skill of a category that is off is refused (`category_off`); the panel offers none (an off category cannot be expanded) | Review |
| K13 | The catalog may carry a short `setup` text; the onboarding's summary shows it as "Machine setup". This keeps pi-molagent's `/molagent:init` wording out of Pi Studio | Owner (loose coupling), 2026-12-15 |
| K14 | Removing a pack (or uninstalling the package) drops its switches with its `settings.json` entry. Switching the package off and on in Settings → Extensions keeps them (`package-filters.json`, unchanged) | Review; PM |
| K15 | The pi-molagent work is tracked in this plan (sprint 194) and edits `../pi-molagent`, with that repository's own gates | Owner, 2026-12-15 |
| K16 | Release order: Pi Studio first (it works with the old pi-molagent: no catalog, flat list, step skipped), then pi-molagent (an old Pi Studio with the new pi-molagent would offer the removed command) | Review |
| K17 | **Categories list folders.** Each category carries `folders` (package-relative paths); the field layer (`fields` and field ids) is not part of the contract (a package may keep its own `fields` key, ignored). Every category needs at least one folder, so every switch has a rule to write. Folder segments are an allowlist (`[A-Za-z0-9._-]`), not a denylist. In code the package's file is the **category manifest** (`CategoryManifest`), distinct from the daemon's skill list (`buildCatalog`) | Code review 2026-12-15 (simpler contract; an empty category could not be turned off; `@(a\|b)` passed the denylist) |
| K18 | **One lock for every write of Pi's settings.** Skill toggles, category switches, the reconcile and every queued mutation write `settings.json` under the daemon-wide Pi packages lock, so a write never interleaves with another or with a `pi install`/`pi update` the daemon runs (which rewrite `packages` from their own copy). A toggle stays outside the FIFO queue (D21) but waits for a running Pi package command. `settings_unreadable` is Pi's own load error (Pi reads under its file lock), not a separate unlocked read | Code review 2026-12-15: overlapping writes answered a false `settings_unreadable` (reproduced, 2 of 17 pairs) |
| K19 | **The reconcile at start is its own call**, made once the daemon listens, whatever `autoSync` says (it only completes switches the user made). It also runs after every sync or update the daemon ran | Code review 2026-12-15: it ran only as a side effect of the boot sync's `onChanged` |
| K20 | **Manifests are read from Pi's installed path** (`listConfiguredPackages()[].installedPath`). A category switch and the reconcile read settings and manifests only, without resolving skills; the answer is one list build | Code review 2026-12-15 |
| K21 | **A switched-off package's category switches are disabled** in Settings → Skills (they read "on" while nothing loads, and every press answered `package_off`). Every domain error of the feature has a message | Code review 2026-12-15 |
| K22 | **Onboarding ticks follow what is already set**: for a package where any category that is not `always` is off, each tick is the category's current state; otherwise its `default`. A package switched off is not listed. (A package the user had set to all-on reads as untouched and gets the defaults) | Code review 2026-12-15: a second desktop or a reinstall overwrote the daemon-wide choice |
| K23 | `invalid_category` answers name the offending id in `message` | Code review 2026-12-15 |

## Ground truth (Pi 1.9.1, the version we ship; proofs P1–P8 are s193/t001)

- **Filter evaluation** (`dist/core/package-manager.js` `applyPatterns`, `matchesAnyPattern`, `matchesAnyExactPattern`):
  plain patterns include (none = all), then `!` globs exclude, then `+` exact paths force-include, then `-` exact
  paths force-exclude. Patterns are matched against the `SKILL.md` path relative to the package root (and, for a
  `SKILL.md`, its parent folder), with `minimatch`.
- **Package skill layout**: pi-molagent declares `pi.skills: ["./packs"]`; skills sit at
  `packs/<field>/<pack>/<skill>/SKILL.md` (three levels under `packs/`). `collectSkillEntries` stops descending at a
  folder holding a `SKILL.md`.
- `skills: []` disables every skill of the package (`applyPackageFilter`).
- Today's toggles (`toggle-patterns.ts` `packagePattern`, `applyPackageToggle`) write `+<rel>`/`-<rel>` with
  `<rel>` = the `SKILL.md` path relative to the package root, through Pi's `SettingsManager`.
- `DefaultPackageManager.resolve()` lists every skill of a package with `enabled` false for filtered ones, so
  counts of off categories come from the same list.
- The curated planner's `offeredStatus` (`packages/server/src/extensions/sync-planner.ts`) reads any object-form entry
  as `user_modified` today.

Proofs to run against the installed Pi with a fixture package (s193/t001):

| # | Claim |
|---|-------|
| P1 | `!<folder>/**` excludes `SKILL.md` files one, two and three levels below `<folder>` |
| P2 | `+<rel>` re-includes a skill excluded by P1's rule (why K6 drops them) |
| P3 | `-<rel>` excludes a skill whatever `+` and `!` say |
| P4 | A rule for a folder that does not exist changes nothing; a skill created later in that folder is excluded |
| P5 | `skills: []` excludes every skill of the package (why K7) |
| P6 | A `skills` filter leaves the package's extensions loading |
| P7 | `pi install <same source>` and `pi update --extensions` keep an object entry's `skills` array byte-identical |
| P8 | A `!` rule is not rewritten by Pi Studio's own per-skill toggle on another skill (`replacePattern` replaces only its own stripped pattern) |

## Package contract

`package.json` of the package:

```jsonc
{
  "piStudio": { "skillCategories": "catalog.json" }   // a package-relative file path
}
```

The category manifest (the "catalog" file; `CategoryManifest` in code); the daemon reads only these keys and ignores
every other (pi-molagent keeps its own `fields` titles for its skill map):

```jsonc
{
  "catalog": 2,
  "setup": "Run /molagent:init to configure scientific programs and cluster settings.",   // optional
  "categories": [
    { "id": "core", "label": "Core", "folders": ["packs/core", "packs/building-analysis"], "always": true },
    { "id": "molecular-dynamics", "label": "Molecular dynamics", "folders": ["packs/molecular-dynamics", "packs/force-fields"], "default": true },
    …
  ]
}
```

Validation (any failure: no categories for this package, one `warn` log per package and reason):

- `piStudio.skillCategories` is a relative path whose real path (symlinks resolved) is inside the package root's; the
  file is at most 64 KiB of JSON.
- `catalog` is exactly `2` (another version: no categories, no warning beyond the log).
- `categories`: 1–32 entries; `id` matches `^[a-z0-9][a-z0-9-]{0,39}$` and is unique; `label` 1–80 characters after
  trimming; `folders` 1–16 entries, at most 64 over the manifest; `always` and `default` optional booleans (default
  `false`).
- A folder is a package-relative `/`-separated path whose every segment matches `^[A-Za-z0-9._-]+$` and is not `.`
  or `..` (it becomes a glob rule); no folder equals another or is inside another, across all categories. A folder
  need not exist (an empty category).
- `setup`: optional, 1–200 characters after trimming.

A skill belongs to the category whose folder is a path prefix of the skill's `SKILL.md` path relative to the package
root. A skill under no folder has no category ("Other skills", § Settings → Skills).

## Public contract

### Wire (feature flag `skillCategories`; append-only)

```
SkillInfo        + category?: string                      // the category id, packages with a valid catalog only
PiPackageInfo    + skillCategories?: {
                     setup?: string,
                     categories: SkillCategoryInfo[]      // catalog order
                   }
SkillCategoryInfo { id, label, always: boolean, default: boolean, enabled: boolean, skillCount: number }
                    // enabled: always, or no folder of the category has its rule (K5)
                    // skillCount: listed skills of the category, whatever their own switch
```

| RPC | Request | Response |
|-----|---------|----------|
| `skills_set_categories_request` | `source` (as listed in `packages[]`), `enabled: Record<categoryId, boolean>` (ids not named are left as they are) | `{ok, error?, message?, skills, packages}` |

- Domain errors (`{ok:false}`, never `rpc_error`), unknown strings rendered verbatim: `not_found` (no `settings.json`
  entry for `source`), `no_categories` (no valid catalog), `invalid_category` (an unknown id, or an `always` one;
  `message` names it, K23), `package_off` (the package is switched off in Settings → Extensions),
  `settings_unreadable` (Pi could not load `settings.json`, K18).
- `skills_set_enabled_request` gains the error `category_off` (K12).
- A write broadcasts `skills_changed {reason:"mutation"}`, like a toggle.
- SDK (`PiStudioClient`): `setSkillCategories(source, enabled)`; `listSkills()` unchanged in shape.

### Storage algorithm

```
rule(folder) = "!" + folder + "/**"

setCategories(source, changes):                 // outside the FIFO queue (D21), under the Pi packages lock (K18)
  settings = Pi's SettingsManager               ; load error → settings_unreadable
  entry   = settings.packages[i] with that source  ; none → not_found
  catalog = readManifest(entry's installedPath)  ; none or invalid → no_categories   (K20, no skill resolve)
  refuse unknown or `always` ids                 → invalid_category
  entry switched off                             → package_off
  skills  = copy of entry.skills ?? []
  for (id, on) in changes:
      folders = id's folders
      if on:  remove rule(f) for f in folders
      else:   add rule(f) for each f missing; remove every "+p" with p under some f + "/"   // K6
  reconcile(skills, catalog)
  write(entry, skills)                            // K7: [] → key removed; no arrays left → bare source

reconcile(skills, catalog):                       // K5: a category with any rule is off; complete it
  for each category c, not always:
      if some rule(f) of c is in skills: add the missing rule(f) of c; drop "+p" under c's folders
  (writes nothing when the array is unchanged)
```

Rule strings are compared exactly; any other pattern in the array (the user's own globs, `-p`, a `+p` elsewhere) is
kept in place and order.

### Reconcile

The reconcile runs, per package with a valid catalog and an object entry:

1. inside every `setCategories` write;
2. after every extension sync or `pi update --extensions` the daemon ran (`ExtensionsService` `onChanged` reasons
   `sync` and `update`), under the Pi packages lock;
3. once at daemon start, as its own call once the daemon listens, whatever `daemon.extensions.autoSync` says (K19).

It reads settings and manifests only (K20); it writes only when an array changes.

A `pi update` run outside Pi Studio leaves a newly added folder of an off category loaded until one of the three.

Also: an ended sync broadcasts `skills_changed {reason:"external"}` as an ended update already does, so an open
Settings → Skills follows an install or update of a package.

### Planner rule (K8)

```
offeredStatus(offered, entry):
  no entry                                         → user_removed
  entry source ≠ offered.installedSpec             → user_modified
  entry is a string                                → installed
  entry is an object whose keys ⊆ {source, skills} → installed      // new
  otherwise                                        → user_modified  // e.g. switched off: every type []
```

The same function serves `planSync`, `planRemovals` and the reports, so Remove pack uninstalls such an entry, and a
preexisting entry never offered stays the user's (unchanged).

## Settings → Skills

```
<package source>   [kind] [curated] [pinned]                        (header unchanged)
  ▸ Core (always on)                 9 skills   🔒                  always: lock, no switch, can expand
  ▾ Molecular dynamics                          [on]                 on: can expand; flat list of its skills
      dft-charges-v2                             [on]                  per-skill switches as today
      …
    Quantum chemistry and DFT       18 skills   [off]                off: no arrow, cannot expand, count
  ▾ Monte Carlo simulations                     [on]
      No skills yet.                                                 empty and on, expanded
    Other skills                                                     only when a skill matches no field
      …
"Pi skills", "Agent Skills", other packages, "Skill paths": unchanged
Footnote unchanged: "Changes apply to newly started agent sessions."
```

- Categories in catalog order; skills inside a category sorted by name, no sub-groups (fields are never shown).
- Expansion is component state; categories start collapsed; turning a category off collapses it.
- A category switch is optimistic like a skill toggle and rolls back on `{ok:false}` (message as today's toggle error).
- Search: a category shows only its matching skills; categories without a match are hidden; an off category with
  matches stays collapsed and shows the match count.
- Packages without `skillCategories`, and every package on a daemon without the flag: today's flat group.
- A package switched off in Settings → Extensions: its category switches are disabled (K21).
- Error texts: `category_off` "Turn its category on first.", `package_off` "This package is switched off in Settings →
  Extensions.", `no_categories` "This package no longer lists skill categories.", `invalid_category` the daemon's
  `message`.
- No confirmation on any switch (K9).

## Onboarding

The research-interests step, the summary rows and the workspace screen texts are specified in
[desktop-onboarding.md § Addition 2026-12-15](desktop-onboarding.md). It uses only this contract: the persona's
packs, `listSkills()` → `packages[].skillCategories`, and `setSkillCategories`.

## pi-molagent (sprint 194)

What pi-molagent changes for this contract (its own docs carry the detail):

- (K17, review) Each category lists its `folders` instead of field ids; the top-level `fields` stays as pi-molagent's
  own data (titles and order of its skill map), unread by Pi Studio.
- `catalog.json` becomes version 2: `categories` per the PM's table (Core always: `core`, `building-analysis`;
  Molecular dynamics default on: `molecular-dynamics`, `force-fields`; Quantum chemistry and DFT default on:
  `quantum-chemistry`; Coarse-grained simulations, Machine-learned interatomic potentials (MLIPs), Monte Carlo
  simulations, Kinetic Monte Carlo, QM/MM and multiscale, Cheminformatics and docking: default off, each with one
  field whose folder does not exist yet). `choices` removed; `fields` kept (its skill map orders by them); `setup`
  added. No folder moves. `package.json` gains `piStudio.skillCategories`.
- `/molagent:onboarding`, the work profile and everything reading it are removed; a saved `profile` and the removed
  `sharing.profile`, `sharing.skills`, `sharing.records` keys are ignored without a warning; `sharing.feedback` stays.
- The skill names the session block gives the model come from the skills Pi loaded, never from the disk scan alone,
  so switched-off skills are never named (the skill map already does this).
- `/molagent:init` checks programs for every skill on disk.
- The force-field pipelines' instructions need no Gaussian skill's `SKILL.md`.

## Data & persistence touchpoints

| Store | Written by | Change |
|-------|-----------|--------|
| `<agentDir>/settings.json` `packages[i].skills` | `setCategories`, reconcile (Pi `SettingsManager`) | `!<folder>/**` rules added/removed; `+p` under an off folder dropped |
| `$PI_STUDIO_HOME/package-filters.json` | package off/on (unchanged) | keeps the rules while the package is off |
| `extensions-state.json` | unchanged | — |
| The package's catalog file | the package | read on every `skills_list` (no cache; the list is re-derived on every call today) |

## Error handling & edge cases

| Case | Behaviour |
|------|-----------|
| Catalog missing, unreadable, too large, invalid, or another `catalog` version | No `skillCategories`, no `category`; flat group; one warning log per package and reason |
| `skills_set_categories_request` before the package is installed | `not_found`; nothing written (the curated sync would read a preexisting entry as the user's) |
| Package switched off (every type `[]`) | Categories listed with their derived state and their switches disabled (K21); a category write answers `{ok:false, error:"package_off"}`; per-skill toggles as today |
| Two writes at once (two packages in the onboarding, a toggle during a reconcile or a `pi install`) | Serialized by the Pi packages lock (K18): both land, no false `settings_unreadable` |
| A folder named by the catalog does not exist | Its rule is written when its category is off; 0 skills; "No skills yet." when on and expanded |
| An update adds a category | It starts on (K5) |
| An update adds a folder to an off category | Loaded until the reconcile (§ Reconcile) |
| An update removes a field or a category | Its rules stay in the array as plain patterns (harmless; matched by nothing or by the old folder); not shown |
| The user's own `!`/glob patterns in the array | Kept; a category whose folder the user's glob excludes still reads on (only the exact rule counts) |
| A per-skill `+` under a folder, then the category turned off | `+` dropped (K6); the skill is off with its category |
| A per-skill `-`, category off then on | `-` kept; the skill stays off |
| `skills_set_enabled_request` on a skill of an off category | `category_off`, nothing written |
| Every category turned on and no other pattern | `skills` key removed; entry collapses to the bare source string |
| Two packages declare the same category ids | Independent: state and requests are per `source` |
| Running agents | Unchanged until their next session start (Pi loads skills at session start) |

## Acceptance criteria

1. With pi-molagent's version-2 catalog installed, `skills_list` carries `skillCategories` with the PM's nine
   categories in order and `category` on each MolAgent skill; Core reads `always`.
2. Turning Quantum chemistry and DFT off writes exactly `!packs/quantum-chemistry/**` into MolAgent's `skills`
   array, a new agent session loads none of its skills (`/skill:gaussian-sp` unknown, not in the skill map), and
   MolAgent's extension still loads.
3. A skill folder added under `packs/quantum-chemistry/` while the category is off is off in the next list.
4. Turning an empty category off writes its rule; a skill added to its folder later is off.
5. A per-skill `+` under a folder is removed when its category goes off; a per-skill `-` survives off-then-on.
6. Turning every category on leaves no `skills` key; with no other filter the entry is the bare source string.
7. After any category or skill switch inside MolAgent, Settings → Extensions shows MolAgent "Installed" (no
   "Changed by you"), no confirmation appears, and Remove pack uninstalls it.
8. Switching MolAgent off and on in Settings → Extensions restores every category switch.
9. A daemon without `skillCategories`, a package without the `piStudio` key, and an invalid catalog all show the flat
   list.
10. Settings → Skills renders as § Settings → Skills; Pi skills and Agent Skills are unchanged.
11. A catalog that adds a folder to an off category gets the folder's rule after the next daemon-run update or start.
    *Seen 2026-12-15:* a field `dft-extras` added to Quantum chemistry in the installed catalog; a daemon start
    appended `!packs/dft-extras/**` to the entry and kept the other rules. (With `autoSync` false nothing runs.)
12. No source file of `packages/` names pi-molagent outside tests and fixtures (`grep -ri molagent` over
    `packages/*/src`, excluding tests, matches only the persona's display texts and the existing app name).
    *Seen 2026-12-15:* matches are the persona/app-name texts, `curated-packs.ts` (the pack's own source, which
    predates this change), comments, and the unrelated `app.molagent.ai` pairing URL.

## TODO(verify)

- [x] P1–P8 against Pi 1.9.1, proven 2026-12-15 (s193/t001): P1–P6 and P8 in
      `packages/server/src/resources/category-filters.pi.test.ts`; P7 run with the bundled Pi CLI on a local package
      in a throwaway `PI_CODING_AGENT_DIR` (`pi install` and `pi update --extensions` keep an object entry's `skills`
      byte-identical; when the entry's `source` differs from Pi's normalised form, `pi install` rewrites only `source`).
      Run again 2026-12-15 (s197/t002) with the GitHub source `git:github.com/avatsaev/pi-molagent` (real clone): both
      commands left `settings.json` byte-identical (the update found nothing new to pull). Not run: an npm source.
- [x] `SettingsManager.setPackages` keeps the key order of the entry and leaves the other entries untouched: seen
      2026-12-15 in the live runs (`source` then `skills`, the three bare npm entries unchanged after category writes
      and reconciles). Unknown extra keys of another entry were not exercised.
- [x] pi-molagent: where Pi's loaded-skill list is available for the session block (s194/t003, 2026-12-15): the block is
      built only at `before_agent_start`, where `event.systemPromptOptions.skills` is in hand; `loadedSkills` filters the
      probe with it. Without a skills array (old Pi) the block keeps the disk scan.
- [x] pi-molagent's complete gate (s194/t005): acceptance, `test/release/run.mjs`, `test/updates/run.mjs`,
      `test/init/check.mjs`, `test/probe/check.mjs`, `test/tools/check.mjs`, `test/skills/run.mjs`, `test/status_check.mjs`,
      `npx tsc --noEmit -p .`. On 2026-12-15 probe-4, four skill checks and 14 tsc errors fail on `HEAD` too.
