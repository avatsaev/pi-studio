# Task 004 — Documents and spec close — Summary

- **Sprint:** sprints/sprint-163-onboarding-close
- **Completed:** 2026-11-30
- **Status:** done (its `Depends on` 163/t002 and 163/t003 are blocked, see their files; the documents record what was and was not checked)

## What was done
- Agent (code-side docs): `desktop/README.md` (first-launch paragraph, `--onboarding`), `desktop/docs/platform-checks.md` (section "Onboarding rows (Linux, 2026-11-30)", rows O-L1–O-L7 and a "Not checked" line), root `README.md` (Desktop step 2), root `AGENTS.md` (the binary is downloaded when "This machine" is chosen; one clause: onboarding built, Linux-checked, macOS/Windows pending), `fern/pages/quickstart.mdx` (first launch), `packages/workbench/README.md` (`features/onboarding/`, tour, Settings → Extensions). Already correct and left alone: `desktop/AGENTS.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md`, `packages/workbench/AGENTS.md`, the server/cli/protocol AGENTS.
- Orchestrator: `packages/client/AGENTS.md` (the pack methods and `onExtensionPacksChanged` were missing from the method table); `swe/`: the three specs' status lines and ticked criteria (live items dated 2026-11-30, open items marked), `TODO(verify)` answers (O4, O11), `swe/MAIN-SCOPE.md` rows and the open-questions entry, `swe/architecture/workbench-host-adapter.md` (the `onboarding` member row), `swe/grills/desktop-onboarding.md` status, `swe/sprints/PLAN.md` coverage rows.

## Checks
- `cd fern && fern check`: **not run**, no `fern` CLI in the repo or on `PATH` (`npx --no-install fern check` cannot resolve it). Only `fern/pages/quickstart.mdx` changed, in plain MDX.
- `grep -rn -i "first launch|first run|first-run"` over `desktop/docs`, `desktop/README.md`, `desktop/AGENTS.md`, `fern`, `README.md`: no document says the first launch installs or starts the local daemon without asking.

## Acceptance criteria
- [x] No document says the first launch installs the local daemon without asking.
- [x] The control protocol page lists the new flag, commands, event and `ui.inspect` part (already, from 161/t005).
- [x] Spec, index and plan rows say built, with sprints 159–163 (and name what is still unchecked).

## Follow-ups
`desktop/README.md` line 15 still says the daemon starts "through the installed `pi-studio` CLI" (stale since the app installs its own binary; outside this change).
