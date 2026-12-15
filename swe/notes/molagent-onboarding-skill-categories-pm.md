# MolAgent onboarding and skill categories

Checked against `origin/main` of `avatsaev/pi-studio` (`eadce58`) and `avatsaev/pi-molagent` (`b11acab`) on 2026-12-14.
Changes are needed in **both** repositories.

## Summary

- The MolAgent workspace gets a native **skill categories** screen. It replaces the current "Your science work" step. The user ticks research areas (molecular dynamics, quantum chemistry, …). Each area is a **category** of MolAgent skills with one on/off switch.
- The screen only sets those switches. Nothing is sent anywhere: no survey, no sharing, no consent checkbox.
- **Settings → Skills** shows MolAgent's skills by category: one switch per category, and a flat list of its skills. Core is always on.
- MolAgent's `/molagent:onboarding` command and its "kinds of work" profile are removed. The category switches replace them.
- Every skill is still downloaded. A switch only decides which skills the agent sees.

## Words used here

| Word | Meaning |
|---|---|
| Category | A research area with one switch, e.g. Molecular dynamics. Defined in MolAgent's `catalog.json`. |
| Layer | A skill folder that belongs to a category ("field" in `catalog.json`), e.g. Force fields belongs to Molecular dynamics. Used only to know which skills are in which category. **Never shown in the app.** |
| Switch | Pi's own skill on/off setting in `<agent folder>/settings.json` (`packages[i].skills` filter). Settings → Skills uses the same mechanism today. |
| Off | Pi does not load the skill in new chats, so the agent does not see it. MolAgent's skill map and `molagent_skills` tool do not name it either (`docs/CONFIG.md`: "A skill you switched off in pi's settings is in neither"). The files stay on disk. |
| Core | Skills that are always on and have no switch. |

## How it works today (reference)

- **Choosing "Scientist"** adds the curated pack `science` and turns the molecule viewer on (`personaPlan` in `onboarding-flow.ts`).
  - The pack installs MolAgent as one git package, `git:github.com/avatsaev/pi-molagent` (`packages/server/src/extensions/curated-packs.ts`).
  - Every skill is downloaded, and Pi loads everything under `./packs` (MolAgent `package.json`, `pi.skills`).
- **The science step** (`ScienceStep.tsx`; spec `swe/features/desktop-onboarding.md` S1–S9) comes after the provider step.
  - It waits for the install, then runs `/molagent:onboarding` in a temporary agent and shows its chat-style dialogs.
  - The command writes `profile` and `sharing` into `molagent.json`.
  - The profile only changes how the skill map lists skills. Nothing is sent ("Nothing is sent until MolAgent adds a way to send it", `extension/onboarding.ts`).
- **Settings → Skills** shows MolAgent's skills as one flat group, labelled with the package source, with one switch per skill (`buildSkillGroups` in `skills-presentation.ts`). The user's own skills appear in the "Pi skills" group.
- **Skills today: 35.**
  - Core: 5
  - Building and analysing structures: 4
  - Molecular dynamics: 5
  - Force fields: 3
  - Quantum chemistry: 18
  - Coarse-grained and Machine-learned potentials are in `catalog.json` but have no skills.

---

## 1. Categories

| Category (label shown) | Layers today (internal, not shown) | Ticked by default |
|---|---|---|
| Core (not in the onboarding list) | `packs/core`, `packs/building-analysis` | always on, no switch |
| Molecular dynamics | `packs/molecular-dynamics` (LAMMPS), `packs/force-fields` (OPLS: `forcefield-opls`, `dihedral-fit-pipeline`, `dft-charges-v2`) | yes |
| Quantum chemistry and DFT | `packs/quantum-chemistry` (Gaussian). Periodic DFT goes here when it has skills. | yes |
| Coarse-grained simulations | none yet | no |
| Machine-learned interatomic potentials (MLIPs) | none yet | no |
| Monte Carlo simulations | none yet | no |
| Kinetic Monte Carlo | none yet | no |
| QM/MM and multiscale | none yet | no |
| Cheminformatics and docking | none yet | no |

Rules:
- **Force fields belongs to Molecular dynamics, not its own category.**
- **No folders move.** `packs/force-fields/opls/…` stays where it is, and the grouping lives in `catalog.json`. Moving folders would break:
  - `skill_dir()` in `lib/molagent_paths.py`, which finds skills in `packs/*/*/<name>`
  - the skill map's grouping
  - the tests
- **New topics go into an existing category:**
  - enhanced sampling and free energy → Molecular dynamics
  - periodic DFT, spectroscopy, ab initio MD → Quantum chemistry and DFT
  - DPD, MARTINI → Coarse-grained simulations
- **Empty categories still have a switch.** Its state is kept, so the category's skills come on, or stay off, when they arrive in an update.
- **`catalog.json` is the only source** for the list, labels and defaults. Pi Studio never hardcodes them.

---

## 2. Onboarding (Pi Studio, `packages/workbench/src/features/onboarding/`)

The welcome screens, the daemon step and the provider step do not change. The Coding workspace does not change.

### 2.1 Workspace screen (`PersonaStep.tsx`)

Text changes, plus icons. The cards, the default (Coding), Back, Continue and what each choice does all stay the same. The internal id `scientist` can stay.

| Element | Current | New |
|---|---|---|
| Heading | What do you do with Pi Studio? | Choose your workspace |
| Card 1 title | Coding | Coding (unchanged) |
| Card 1 text | Agentic coding with Pi. Changes nothing on the daemon. | AI-assisted software development and general-purpose coding. |
| Card 2 title | Scientist | Computational Chemistry - MolAgent |
| Card 2 text | Adds the science tools (pi-molagent: molecular simulation skills) and turns the molecule viewer on, for this daemon. | AI-assisted molecular simulations, computational chemistry and materials research. |

Icons are new (the cards have none today): a small icon above each card title, a code icon (`</>`) for Coding and an atom icon for MolAgent.

### 2.2 Skill categories screen (replaces "Your science work")

**Where and when:**
- In the same place as today's science step: after the provider step (or where the provider step is skipped), before the summary.
- MolAgent workspace only. Coding never sees it.

**Waiting for the install:**
- The categories come from the installed MolAgent package, so the screen waits for the `science` pack install, as today's science step does (S3).
- While waiting it shows "Installing science tools…" with a spinner and no buttons.

**The screen is skipped** when any of these is true. All skills then stay on and no switch is written:
- the install failed (S4 today). The summary shows the failure and Retry, as today;
- the daemon does not support categories (an older daemon);
- the installed MolAgent has no categories in `catalog.json` (an older MolAgent).

In all three cases the user can set categories later in Settings → Skills.

**Layout:**
- **Heading:** Your research interests
- **Question:** Which areas are relevant to your research?
- **Subtitle:** MolAgent turns on the skills of the areas you select. You can change this anytime in Settings → Skills.
- **One panel containing:**
  - a first row with a **Select all** checkbox on the left and the count on the right, e.g. "2 selected";
  - a divider;
  - one checkbox per category, in `catalog.json` order (section 1). Only the label; nothing about how many skills a category has.
- **No** consent checkbox, **no** sharing text, **no** "Something else" / free-text field.
- **Buttons:** one button at the bottom right, **Continue**, in the existing onboarding button style.
  - No Skip.
  - No Back: the onboarding has no Back after the connection step today (`canGoBack`).
- Native checkboxes in the existing styling, not the chat-style `AskCard`.

**Checkbox behavior:**
- **Initial state:** the default categories (Molecular dynamics, Quantum chemistry and DFT) are ticked, all others unticked.
- **Select all:**
  - ticking it ticks every category; unticking it clears them all;
  - it shows unticked when no category is ticked, ticked when all are, and mixed (indeterminate) when some are. The initial state is mixed.

**On Continue:**

| State | Result |
|---|---|
| Some categories ticked | Those categories on, all others off. Core on. |
| Nothing ticked | Every category off; only Core is on. No warning: this is the user's choice. |
| Saving the switches fails | The onboarding still goes on to the summary. The summary says the categories could not be saved and should be set in Settings → Skills. |

Nothing from this screen is sent anywhere, and nothing is written to `molagent.json`.

**To remove** with the old step:
- `ScienceStep.tsx`, `science-step.ts`, `science-work-store.ts`, `ScienceOutcome`
- the `/molagent:onboarding` run in a temporary agent and its dialog display (S5, S6)

The cleanup of leftover temporary agents (S7) can stay for one release, to remove leftovers made by older versions.

### 2.3 Summary screen (`summary-step.ts`, `SummaryStep.tsx`)

Rows for the MolAgent workspace. The values are live data, as today.

| Row | Current label | New label | Value |
|---|---|---|---|
| Daemon | Daemon | Daemon (unchanged) | unchanged |
| Connection type | Kind | Connection | unchanged ("SSH host", "This machine", …) |
| Version | Version | Version (unchanged) | unchanged, including the outdated-daemon warning |
| Model provider | Model provider | Model providers | unchanged |
| Pack state | Science tools | MolAgent science tools | unchanged, including Retry |
| Prerequisites | Python for plots | unchanged | unchanged |
| Kind of work | Kind of work | **removed** | — |
| Skill categories | (new) | Skill categories | The categories switched on, e.g. "Molecular dynamics, Quantum chemistry and DFT". "None (Core only)" when nothing was ticked. "All. Change them in Settings → Skills" when the screen was skipped because of an older daemon or MolAgent. Not shown when the install failed. |
| Machine setup | Machine setup | Machine setup (unchanged) | New text: "Run /molagent:init to configure scientific programs and cluster settings." **Always shown** for MolAgent. Today `scienceRows()` shows it only when the science step ran. |

**Button:**
- MolAgent workspace: "Start using Pi Studio" (`SummaryStep.tsx:58`) becomes **"Start using MolAgent"**.
- Coding workspace: keeps "Start using Pi Studio".
- What the button does (`finish`) is unchanged.

---

## 3. Settings → Skills (Pi Studio, `packages/workbench/src/features/skills/`)

MolAgent's package group is shown by category. Each category opens to **one flat list of all its skills**, with no sub-groups by folder or layer:

```
git:github.com/avatsaev/pi-molagent
  Core (always on)                 locked     ▸  9 skills
  Molecular dynamics               [on]       ▾
      dft-charges-v2               [on]
      dihedral-fit-pipeline        [on]
      extract-molecules            [on]
      forcefield-opls              [on]
      lammps                       [on]
      …
  Quantum chemistry and DFT        [off]         18 skills
  Monte Carlo simulations          [on]       ▾
      No skills yet.
  …
```

Rules:
- **Core:** a lock icon, no switch. It can be expanded to see its skills.
- **A category that is on** can be expanded. It shows all its skills in one list, and the per-skill switches inside it work as today.
- **A category that is off** stays collapsed and cannot be expanded. It shows its number of skills.
- **An empty category** that is on and expanded shows the small sentence "No skills yet." This is the only place that sentence appears.
- **A category switch covers the whole category**, including skills that updates add later (section 4).
- **Unchanged:**
  - the other groups: Pi skills (where the user's own skills are, as today), Agent Skills, other packages, Skill paths;
  - the footnote "Changes apply to newly started agent sessions."

---

## 4. How a category switch is stored (Pi Studio daemon)

- **Where:** in Pi's own settings, i.e. the MolAgent entry's `skills` filter in `<agent folder>/settings.json`. It is written through Pi's `SettingsManager`, like today's skill switches (`skills-manager` D10, `packages/server/src/resources/toggle-patterns.ts`). No new settings file.
- **One rule per layer folder** (e.g. exclude `packs/quantum-chemistry/**`), not one rule per skill.
  - This way a skill added by an update follows its category's switch. With per-skill rules, a new skill would show up **on** inside an **off** category.
  - Pi accepts `!` and glob patterns in filters (`swe/architecture/pi-resource-management.md`, `applyPatterns`).
  - The exact rule form, and how it combines with per-skill `+`/`-` rules, must be **verified against Pi 1.4.0 by a test**, as `toggle-patterns.test.ts` does for today's switches.
- **Only the `skills` filter changes.** Never `extensions`, `prompts` or `themes`: MolAgent's extension must keep loading.
- **Empty categories** get their rule too, against the folder named in `catalog.json`: on means no rule, off means exclude that folder. Skills that arrive later then follow it.
- **The daemon reads the categories** from the installed package's `catalog.json` and sends them to the app, for example with `skills_list`. This sits behind a new feature flag, so older apps and daemons keep today's flat list.
- **Filters survive reinstalls:** `pi install` keeps an existing entry's filters and only rewrites `source` (spike `swe/sprints/sprint-077-skills-install/done/task-001-spike-pi-install-filters-summary.md`).
- **The MolAgent on/off switch** (Settings → Extensions, the package row) is unchanged and sits above the categories.
  - Off loads nothing from MolAgent: its skills and its extension.
  - Today, switching it off saves the entry's filters in `package-filters.json`, and switching it on puts them back (`package-switch.ts`). So the category switches come back as they were. Keep it that way.

**Rule, already handled by this design (no extra work): save the switches only after MolAgent is installed.**
- The curated sync treats an entry that is already in `settings.json` as the user's own and never installs it (`planSync` in `sync-planner.ts`: `preexisting` → `user_modified`).
- Saving switches before the install would therefore stop MolAgent from being installed.
- The screen waits for the install (2.2), so this cannot happen. Keep it that way.

**Must fix: no warnings when skills inside MolAgent are switched on or off.**
- **Today:** as soon as *any* skill switch inside MolAgent changes, its entry in `settings.json` becomes object form, and the planner marks it `user_modified` for good (`offeredStatus` in `sync-planner.ts`). The user then sees two warnings:
  - Settings → Extensions shows **"Changed by you"** in warning colour next to MolAgent (`extensions-presentation.ts:28`);
  - Settings → Skills shows the popup **"Pi-Studio will stop managing this package's updates."** (`SkillsPanel.tsx:116`, D24).
- **Both are misleading.** Updates still arrive (`pi update --extensions` updates every unpinned package), and nothing breaks.
- With this design every MolAgent user sets switches during onboarding, so every user would see these warnings from day one.
- **Required:** neither warning appears when skills inside MolAgent are switched on or off. This covers **both**:
  - category switches (onboarding and Settings → Skills);
  - single-skill switches inside MolAgent (Settings → Skills).
- How to achieve that is the dev's choice.
- **For information only, no change requested:** a `user_modified` entry is also kept installed when its pack is removed (`planRemovals`). So Settings → Extensions → Recommended packs → Science → ⋯ → "Remove pack" would no longer uninstall MolAgent, although its confirmation says "Pi Studio uninstalls the packages it installed from it."

---

## 5. User's own skills

Unchanged. Skills the user makes (`skill-standard`, `tool-pack`, "make it mine") stay where they are today, in `<agent folder>/skills/`, and appear in Settings → Skills under "Pi skills", as now. There are no user-made categories.

---

## 6. Dependencies between skills, and pipelines

- **There is no dependency rule between categories.** A switch only hides a skill from the agent; its files stay on disk.
- **Verified:** pipelines call other skills' scripts through `skill_dir()` (`lib/molagent_paths.py`), which finds the skill folder on disk whatever the switch says. For example:
  - `dihedral-fit-pipeline` runs `gaussian-scan`'s `scan_workflow.py` and `gaussian-scan-analysis`'s `scan_analysis.py`;
  - `dft-charges-v2` uses `gaussian-parse-output` and `structure-convert`.

  So the Force fields pipelines work with Quantum chemistry switched off.
- **One limit:** the agent cannot open the instructions of a skill that is off.
  - **MolAgent task:** make sure each pipeline's `SKILL.md` gives the agent everything it needs without reading a skill from another category.
  - Example to fix: `dihedral-fit-pipeline`'s error table says "gaussian-scan's or gaussian-scan-analysis's Results name the cause."

## 7. Programs (`/molagent:init`)

- **`/molagent:init` finds and saves programs for all skills on disk**, whatever the switches say. It already reads skills from disk, not from the switches (`scanSkills`). Today it only checks the programs of the skills in the work profile (`lib/init.mjs:902`, `loadedByWork`), and that limit goes away with the profile.
- **Pipelines declare their own programs.** `dihedral-fit-pipeline`, for example: `requires: lammps numpy matplotlib`, `optional: gaussian`.
- **A missing program is handled as today:**
  - MolAgent marks the skill as waiting for the program and tells the agent the config key (`extension/context.ts`);
  - `/molagent:init` asks to set missing programs now or later;
  - this is the same whether the category is on or off.

---

## 8. MolAgent changes (`avatsaev/pi-molagent`)

1. **`catalog.json`:**
   - Add categories: label, layers (fields), ticked by default, always on.
   - Add the new categories from section 1, with Force fields as a layer of Molecular dynamics.
   - Remove `choices` (the old kinds of work, including "Everything" and "Something else").
   - Keep `fields` (id, title, folder). The skill map orders by them (`extension/index.ts:297`), and test A55 requires every pack folder to be a field.

   A proposed shape (adjust freely):
   ```jsonc
   {
     "catalog": 2,
     "fields": [
       { "id": "core", "title": "Core", "folder": "packs/core" },
       { "id": "building-analysis", "title": "Building and analysing structures", "folder": "packs/building-analysis" },
       { "id": "molecular-dynamics", "title": "Molecular dynamics", "folder": "packs/molecular-dynamics" },
       { "id": "force-fields", "title": "Force fields", "folder": "packs/force-fields" },
       { "id": "quantum-chemistry", "title": "Quantum chemistry", "folder": "packs/quantum-chemistry" }
       // … one field per new category, folder created when its first skill is added
     ],
     "categories": [
       { "id": "core", "label": "Core", "always": true, "fields": ["core", "building-analysis"] },
       { "id": "molecular-dynamics", "label": "Molecular dynamics", "default": true, "fields": ["molecular-dynamics", "force-fields"] },
       { "id": "quantum-chemistry", "label": "Quantum chemistry and DFT", "default": true, "fields": ["quantum-chemistry"] },
       { "id": "coarse-grained", "label": "Coarse-grained simulations", "default": false, "fields": ["coarse-grained"] }
       // … MLIPs, Monte Carlo, Kinetic Monte Carlo, QM/MM and multiscale, Cheminformatics and docking
     ]
   }
   ```
2. **Remove `/molagent:onboarding` and the work profile:**
   - `extension/onboarding.ts`: the command and its dialogs, and `registerOnboarding` (called at `extension/index.ts:312`).
   - `extension/index.ts:194–216`: no `readProfile`, `loadedSkills` or `notLoadedKinds`. The skill map names every skill that is on.
   - `extension/index.ts:207`: the session-start message "Run /molagent:onboarding to choose the skills for your work."
   - `extension/commands.ts:309–324`: the work-profile lines of `/molagent:doctor`.
   - `extension/context.ts:223`: the "outside the user's work profile" line.
   - `lib/init.mjs:902` and `lib/status.mjs` (`loadedByWork`, `main`): no `profile.work`.
   - `lib/updates.mjs`: `onboardingDate` and the `onboarding` field of `state.json`.
   - `extension/config.ts`: remove `profile`, and `sharing.profile`, `sharing.skills`, `sharing.records`. **Keep `sharing.feedback`**, which `skill-feedback export` uses.
3. **Existing users:** a `profile` already saved in `molagent.json` is ignored. Leaving the old key in the file does nothing.
4. **Pipelines:** check that their instructions work with other categories off (section 6).
5. **Tests and docs:**
   - rewrite onboarding tests A55–A60 in `test/acceptance.mjs`;
   - update `README.md`, `docs/CONFIG.md`, `docs/INSTALL.md` §1 and `docs/QUANTUM.md`, plus their copies in `site/docs/`;
   - add a `CHANGELOG.md` entry.

## 9. Pi Studio changes (`avatsaev/pi-studio`)

1. Workspace screen: text and icons (2.1).
2. Skill categories screen in place of the science step, and removal of the old step (2.2).
3. Summary: labels, the new Skill categories row, the Machine setup row always shown, the button (2.3).
4. Settings → Skills: MolAgent by category, a flat skill list per category, Core locked, "No skills yet." for empty categories (3).
5. Daemon:
   - reads categories from `catalog.json` (new feature flag);
   - writes category switches as folder rules;
   - no "Changed by you" warning or "stop managing updates" popup for category or single-skill switches inside MolAgent (4).

## 10. Existing users and version mixes

- **Users who already finished the onboarding** never see the new screen: the onboarding shows once (stage `done`). After the MolAgent update their saved profile is ignored, so all their skills are on, and they can use categories in Settings → Skills.
- **Per-skill switches set before this change** are kept and shown inside their category.
- **An older daemon or an older MolAgent:** the screen is skipped (all skills on), and Settings → Skills shows today's flat list.
- **No choice made** (screen skipped): every category is on, including empty ones, so their future skills arrive switched on.

## 11. Specs and docs to update

- pi-studio:
  - `swe/features/desktop-onboarding.md` (S1–S9, the science step)
  - `swe/grills/desktop-onboarding.md` (D28–D32)
  - `swe/features/skills-manager.md` (D10, D24)
  - `swe/architecture/pi-resource-management.md` (filters)
- pi-molagent: the docs listed in section 8, item 5.

## 12. Not in this request

- Sending answers anywhere: no survey, no backend, no sharing.
- A free-text "Something else" choice.
- User-made categories.
- Showing layers or sub-folders inside a category.
- Downloading only some skills: MolAgent stays one package.
- Moving MolAgent's skill folders.
- A dependency rule between categories.
- Any change to the Coding workspace.

## 13. Acceptance criteria

**Onboarding**
- [ ] The workspace screen shows the new heading, titles, descriptions and icons. Back and Continue are unchanged.
- [ ] For MolAgent, after the provider step, the skill categories screen appears once the install has finished. No chat-style dialogs appear and `/molagent:onboarding` is not run.
- [ ] The categories, labels and defaults come from `catalog.json`. Molecular dynamics and Quantum chemistry and DFT start ticked.
- [ ] The screen shows no skill counts, no "No skills yet", no free-text field and no consent checkbox.
- [ ] Select all ticks and clears every category, and shows a mixed state for a partial selection.
- [ ] Continue with nothing ticked leaves only Core on.
- [ ] A failed install, an older daemon or an older MolAgent skips the screen, and all skills stay on.
- [ ] Nothing from the screen is sent anywhere or written to `molagent.json`.
- [ ] The summary matches 2.3, and the button reads "Start using MolAgent" for MolAgent and "Start using Pi Studio" for Coding.
- [ ] The Coding onboarding is unchanged.

**Switches and Settings**
- [ ] A category that is off: none of its skills appear in a new chat (no `/skill:<name>`, not in MolAgent's skill map), and a skill added to it by an update is also off.
- [ ] A category that is on: its skills appear in one flat list, and their per-skill switches work as today.
- [ ] An empty category that is on shows "No skills yet." when expanded.
- [ ] Switching categories never changes MolAgent's `extensions` filter, and MolAgent's extension keeps loading.
- [ ] Switching a category on or off (onboarding or Settings → Skills) shows no "Changed by you" in Settings → Extensions and no "Pi-Studio will stop managing this package's updates." popup.
- [ ] Switching a single skill inside MolAgent on or off shows neither warning either.
- [ ] MolAgent keeps receiving updates after any of these switches.
- [ ] The user's own skills still appear under "Pi skills", as today.
- [ ] Switching MolAgent off and on again in Settings → Extensions keeps every category switch as it was.

**MolAgent**
- [ ] `/molagent:onboarding` no longer exists, and nothing tells the user to run it.
- [ ] A saved `profile` is ignored, and `sharing.feedback` still works.
- [ ] `/molagent:init` finds programs for all skills, whatever the switches say.
- [ ] `dihedral-fit-pipeline` and `dft-charges-v2` run with Quantum chemistry and DFT switched off.
