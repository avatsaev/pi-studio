# Task 005 — Live check on Linux, documents, spec close — Summary

- **Sprint:** sprints/sprint-164-science-work-step
- **Completed:** 2026-12-06
- **Status:** done

## What was implemented
Live check of the real window on Linux and the documents.

**Setup.** The debug app (`cargo build -p pistudiodesktop` after the frontend build) copied to a scratch directory and run in a `pi-desktop-xvfb` container (host network, uid 1000, D-Bus session, Xvfb `:99`, WebKitWebDriver on 4444, `--control 7980`, a scratch `--config-dir`). Daemon: the production `node packages/server/dist/daemon/main.js`, version 0.0.137, on 127.0.0.1:7981 with scratch `PI_STUDIO_HOME`, `PI_STUDIO_PI_HOME` and `HOME`, no model credential, real network (pi-molagent 2.0.1 from GitHub). The daemon was reached by the onboarding's Address choice (no "This machine", so no download and nothing touched port 6767). Driven with `webdriver.mjs` and `onboarding-checks.mjs` plus scratch scripts.

**Seen** (`desktop/docs/platform-checks.md` O-L8 to O-L11):
- "Scientist" → provider step skipped → the step "Your science work" showed molagent's three questions as dialog cards; clicking "Molecular dynamics", "Done", "No" wrote `{"profile":{"work":["molecular-dynamics"],…},"sharing":{all false}}`; the summary read "Kind of work: Chosen. MolAgent loads the skills for it" and "Machine setup: Run /molagent:init…"; the daemon's agent list was empty afterwards.
- End of the onboarding: toolbar brand "MolAgent", the X window title "MolAgent", `settings.json` `"appName": "molagent"`; after a relaunch without `--onboarding` the same.
- Esc twice on the first card: no `molagent.json`; summary "Not chosen"; no agent left.
- App killed at the first question: the labelled agent was still there; the next launch's connection deleted it.
- "Coding": no science step, no `appName`, window title "Pi Studio".

**Not seen:** the "Installing science tools…" wait on screen (the install finished during the provider step), the install-failure skip, the sidebar filter live, the name after a daemon switch, macOS and Windows.

Documents: `fern/pages/quickstart.mdx`, `desktop/README.md`, `packages/workbench/README.md`, `desktop/docs/platform-checks.md`, `swe/architecture/workbench-host-adapter.md`; the other `AGENTS.md`/docs were updated by tasks 001–004; the spec's acceptance ticked, status lines of the spec, MAIN-SCOPE, PLAN and the grill set to built.

## Files created / changed
The documents above; `swe/` artifacts.

## How it satisfies the scope
Every live item of the spec's Addition passed except the ones listed as not seen. A workaround found on the way: the daemon must run with automatic installs on (the default); with `PI_STUDIO_EXTENSIONS_AUTOSYNC=false` the pack is selected but not installed and the summary says "Not installed: automatic installs are off on this daemon" (correct behaviour, and the step ends as `unavailable`).

## Build & test results
Wave gate of tasks 001–004 (build, typecheck, lint, `npm test` 372 files / 5496, app check/test/build, `cargo xtask ci` 8 steps). The live run above. `fern check` not run (no CLI).

## Acceptance criteria
- [x] Every live item of the spec's Addition passes, except those listed under "Not seen"
- [x] Documents updated; spec ticked

## Follow-ups / TODO(verify)
Owner gates unchanged (C1; pi-molagent public). The summary's final button still reads "Start using Pi Studio" after "Scientist" (D34 names only the toolbar and the window title). macOS and Windows: the window is now created at `RunEvent::Ready` (`"create": false`): check no flash and single-instance behaviour there.
