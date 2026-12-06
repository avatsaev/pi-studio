# Task 005 — Live check on Linux, documents, spec close

- **Sprint:** sprints/sprint-164-science-work-step
- **Status:** done
- **Type:** test
- **Area:** desktop app + workbench + docs
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-003, task-004

## Goal
The addition is seen working in the real window on Linux, and every document says what was built.

## Context / why
Spec § Acceptance criteria, "Addition 2026-12-06". Scratch daemons and folders only; never a port or
home another process uses (check the port is free first).

## Scope references
- Spec § Addition 2026-12-06, § Acceptance (Addition)
- `desktop/apps/pistudiodesktop/scripts/platform-checks/webdriver.mjs`, the `pi-desktop-xvfb` image (`desktop/docs/development.md` § Without a display)
- Docs: `packages/workbench/AGENTS.md`/`README.md`, `desktop/AGENTS.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md` (`onboarding_app_name`, `appName`), `desktop/docs/platform-checks.md`, `swe/architecture/workbench-host-adapter.md` (`setAppName`), `fern/pages/quickstart.mdx`

## What to build
- Run under Xvfb + WebKitWebDriver with a 0.0.137 local binary pin: Scientist (new folder, this machine or an address) through the science step, answering molagent's questions; Esc twice; Coding; a quit mid-step and the next connection's cleanup; the title after a restart and a daemon switch.
- Update the documents; tick the spec's criteria with dates; PLAN and MAIN-SCOPE rows.

## Acceptance criteria
- [ ] Every live item of the spec's Addition passes, with screenshots or `ui.inspect` output in the summary.
- [ ] Documents updated; spec ticked.

## Test / verification plan
- The run as recorded; `cd fern && fern check` if the CLI is available.
