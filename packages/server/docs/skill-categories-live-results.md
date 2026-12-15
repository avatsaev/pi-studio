# Skill categories — live results

Run 2026-12-15 (sprints 193–196) on the development machine (Linux), against **production daemons** started from
`packages/server/dist/daemon/main.js` with scratch `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` folders (never the
user's), real Pi 1.9.1 (`resolve()` through `pi-sdk.ts`), and the real pi-molagent working tree on its unmerged
branch `skill-categories` (4.0.0, uncommitted). Nothing here ran in the desktop app, on macOS or on Windows.

## Daemon (SDK script against `ws://127.0.0.1:6790`, package added as a local path)

| Step | Seen |
|---|---|
| Feature flag | `skillCategories: true` |
| Initial list | nine categories in catalog order, Core `always`; counts Core 9, Molecular dynamics 8, Quantum chemistry and DFT 18, the six others 0; 35 skills enabled; `setup` text present |
| Quantum chemistry off | `settings.json` entry becomes `{source, skills: ["!packs/quantum-chemistry/**"]}` and nothing else; Gaussian skills enabled 0/18, total 17 |
| Same request again | `ok`, no second write |
| Per-skill toggle inside the off category | `{ok:false, error:"category_off"}` |
| Core off / unknown id | `invalid_category` |
| Quantum on, everything on | the entry is the bare source string again (no `skills` key) |
| Monte Carlo (empty) + Molecular dynamics off | rules `!packs/molecular-dynamics/**`, `!packs/force-fields/**`, `!packs/monte-carlo/**` (one per folder of the category, also for a folder that does not exist yet) |

## Settings → Skills (web-client dev server, Chromium, same daemon)

Seen: the package group shows Core ("always on", lock, "9 skills"), one switch per category, "18 skills" and no
expand arrow for the off Quantum row, expandable rows for the on categories, a flat skill list per expanded category
(8 Molecular dynamics skills, `merge-data` off), "No skills yet." for the expanded empty Monte Carlo, the Agent Skills
group unchanged above it, and the footnote. Flipping the switches in the UI wrote exactly
`["-packs/molecular-dynamics/lammps/merge-data/SKILL.md", "!packs/monte-carlo/**"]` (Quantum back on removed its rule;
the per-skill `-` survived).

## Onboarding (browser harness: the real `<Onboarding>` with an in-memory desktop host, stage `existing`, Vite dev proxy to a second scratch daemon whose `science` pack was pre-installed from a copy of the branch)

Seen: "Choose your workspace" with the icons and the two card texts; after the provider step "Your research interests"
with Molecular dynamics and Quantum chemistry and DFT ticked, Select all mixed, "2 selected"; unticking Quantum and
Continue wrote `!packs/quantum-chemistry/**` plus the six other off categories' rules to the daemon's `settings.json`
(the other packages untouched); the summary read "Connection", "Model providers", "MolAgent science tools: Installed",
"Skill categories: Molecular dynamics", "Machine setup: Run /molagent:init to configure scientific programs and
cluster settings.", button "Start using MolAgent". "Coding": no interests step, no Skill categories row, button
"Start using Pi Studio". Keyboard: Tab order Select all → the eight categories → Continue; Space on a mixed Select all
ticks all (8 selected), again clears all (0).

## Sprint 197 additions (2026-12-15)

- **Acceptance 11 (reconcile at start):** in the second scratch daemon (default `autoSync`), a field `dft-extras` was
  added to Quantum chemistry in the installed catalog (`fields` and the category); the next daemon start appended
  `!packs/dft-extras/**` to the entry and kept its other rules. With `PI_STUDIO_EXTENSIONS_AUTOSYNC=false` nothing ran
  (the daemon then never touches Pi's settings on its own); the spec now says so.
- **P7 with a GitHub source:** in a throwaway `PI_CODING_AGENT_DIR`, `pi install git:github.com/avatsaev/pi-molagent`
  (a real clone) and `pi update --extensions` left an object entry with `!` and `-` rules byte-identical.
- **Acceptance 12:** `grep -i molagent packages/*/src` (tests excluded) matches only the persona and app-name texts,
  the unchanged `curated-packs.ts` source, comments and the `app.molagent.ai` pairing URL.
- A catalog with a field in a category but not declared in `fields` is rejected as invalid (logged, flat list), as specified.

## Code review fixes (sprints 198–199, 2026-12-15)

Production daemon from `packages/server/dist/daemon/main.js`, scratch `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME`/`HOME`,
`autoSync: false`, a copy of the pi-molagent branch at commit `8aaba1f` (categories list `folders`) added as a local
package; SDK script over `ws://127.0.0.1:6791`, then the web-client dev server in Chromium.

| Step | Seen |
|---|---|
| Start reconcile with `autoSync: false` (K19) | an entry holding only `!packs/molecular-dynamics/**` gained `!packs/force-fields/**` at start, before any client connected |
| Overlapping switches (K18) | 10 rounds of three concurrent `setSkillCategories` (off, then on), then two more concurrent: every answer `ok`, every rule present, no `settings_unreadable` |
| `{core: false, nope: true}` (K23) | `invalid_category`, `message` "category core is always on" |
| Switch on a switched-off package | `package_off` |
| Settings → Skills, package off (K21) | the note "This package is switched off in Settings → Extensions." and all eight category switches `disabled` |
| Package back on, switch Kinetic Monte Carlo in the UI | switches enabled; the click wrote `!packs/kinetic-monte-carlo/**` after the existing rules |

Not seen live: the onboarding seeding (K22, unit-tested), a toggle waiting on a running `pi install` (unit-tested with a held lock).

## Not seen

- The desktop app itself (Rust `onboarding_*` commands, the native Help menu, a WebKitGTK/WebView2/WKWebView page).
- The "Installing science tools…" wait on screen; a failed install; nothing ticked ("None (Core only)"); the step
  skipped for a pack without a catalog or a daemon without the flag (unit-tested only).
- A new agent session that lacks the switched-off skills. Pi's own resolve is proven by
  `category-filters.pi.test.ts` and pi-molagent's A270 drives its extension with Pi's list.
- The curated status after a switch (acceptance 7: "Installed", no "Changed by you", Remove pack) against a GitHub
  source; covered by `sync-planner.test.ts`. `pi install`/`pi update --extensions` with an npm or git source (P7).
- Reconcile after a real *update* (an `extensions_update_request` that pulls new code): the start-time reconcile was seen; the update trigger is tested in `bootstrap.test.ts` only.
- Switching MolAgent off and on in Settings → Extensions (acceptance 8): existing mechanism, not re-run.
- A visual nit seen in the first run (Select all's checkbox about 15 px right of the category checkboxes: double padding) was fixed in `InterestsStep.module.css` and re-seen aligned.
