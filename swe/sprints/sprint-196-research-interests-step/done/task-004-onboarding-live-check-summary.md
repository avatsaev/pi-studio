# Task 004 — Live check: the onboarding with research interests — Summary

- **Sprint:** sprints/sprint-196-research-interests-step
- **Completed:** 2026-12-15
- **Status:** done (as a browser-harness check; the desktop app itself was not run)
- **Deviation from the task:** the task asked for the desktop app on Linux. The machine has no display and no built Tauri app, so the real workbench `<Onboarding>` ran in Chromium with an in-memory stand-in for the desktop host (a throwaway Vite page, deleted afterwards) against a second scratch production daemon (port 6791) whose `science` pack was pre-installed from a copy of the pi-molagent branch. Rust's `onboarding_*` commands, the native menu and the platform webview were therefore not exercised.

## Seen (2026-12-15)
- "Choose your workspace": the new heading, both card texts, the code and atom icons; selection highlights the chosen card.
- After the provider step "Your research interests": question and subtitle as specified, Select all mixed with "2 selected", Molecular dynamics and Quantum chemistry and DFT ticked, the six other categories unticked, Core absent, Continue only.
- Unticking Quantum and Continue wrote `!packs/quantum-chemistry/**` and the six other off categories' rules to the daemon's `settings.json`, nothing else (other packages untouched).
- Summary: "Connection", "Model providers", "MolAgent science tools: Installed", "Skill categories: Molecular dynamics", "Machine setup: Run /molagent:init to configure scientific programs and cluster settings.", button "Start using MolAgent".
- "Coding": no step, no Skill categories / Machine setup rows, button "Start using Pi Studio".
- Keyboard: Tab order Select all → eight categories → Continue; Space on a mixed Select all selects all (8), again none (0).
- One visual defect found and fixed: Select all's checkbox sat about 15 px right of the others (double padding); `InterestsStep.module.css` fixed, re-seen aligned (all left edges 333 px).

## Not seen
The desktop app; the "Installing science tools…" wait on screen; an install failure; nothing ticked ("None (Core only)"); a pack without a catalog or a daemon without the flag (the step skipped, "All. Change them in Settings → Skills"); a new chat lacking the Gaussian skills; whether an agent is created (the code creates none).

## Docs
`desktop/docs/platform-checks.md`: O-L8, O-L9, O-L10 marked superseded; O-L12 to O-L14 added, labelled as the browser harness; the "Not checked" paragraph updated. `swe/features/desktop-onboarding.md` acceptance lines and R5 TODO(verify) updated. Results: `packages/server/docs/skill-categories-live-results.md`.

## Acceptance criteria
- [x] Each case recorded with the date; anything not seen named.
