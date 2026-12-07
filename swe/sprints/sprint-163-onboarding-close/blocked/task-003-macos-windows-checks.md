# Task 003 — macOS and Windows runners: unchanged checks, onboarding shown when forced

- **Sprint:** sprints/sprint-163-onboarding-close
- **Status:** blocked
- **Type:** test
- **Area:** desktop platform checks, CI
- **Priority:** P2
- **Estimated size:** S
- **Depends on:** sprint-161/task-004, sprint-162/task-003

## Goal
The macOS and Windows platform checks still pass with scripted runs (no onboarding), and each runner proves
once that `--onboarding` shows the first welcome screen, that "This machine" is disabled on Windows, and
that the Help item exists.

## Context / why
`desktop-onboarding.md` O8, O13, O14, P8. Every release and the platform checks start the app with fresh
folders; they must not stop at an onboarding.

## Scope references
- `.github/workflows/desktop-platform-checks.yml`, `desktop-release.yml` (`update-check`)
- `desktop/apps/pistudiodesktop/scripts/platform-checks/macos.mjs`, `windows.mjs`, `page-ui.mjs`

## What to build
- A step in `macos.mjs` and `windows.mjs`: a second launch with `--onboarding --config-dir <new>`; assert `[data-onboarding-step="welcome-1"]`; on Windows step to the daemon screen and assert "This machine" is disabled; read `ui.inspect.menus` for the Help item.
- The existing steps unchanged.

## Acceptance criteria
- [ ] A pull-request run of the platform checks passes on macOS and Windows with the new steps.
- [ ] The release workflow's `update-check` passes in a pull-request run that touches the update scripts (or is triggered by the workflow's own path filter).

## Test / verification plan
- `cd desktop/apps/pistudiodesktop && npm test`
- The runner workflows on the pull request.

## Blocker
Implemented 2026-11-30 and unit-tested locally; blocked only on its two acceptance criteria, which need a pull-request run of `desktop-platform-checks.yml` and the release workflow's `update-check` on GitHub's macOS and Windows runners. That needs a push, and `implement` never pushes.

What exists: `scripts/platform-checks/onboarding-checks.mjs` (+ `.test.mjs`), `macos.mjs` (`start` takes `extraArgs`; `onboarding.macos.forced`: `ui.inspect.onboarding` is `{stage:"new", forced:true}` and the Help item exists and is disabled; macOS has no WebDriver so welcome-1 cannot be read), `windows.mjs` (`--onboarding --control`; `welcome`, `help-item`, `local-disabled` through `[data-onboarding-step]` and `[data-onboarding-choice="local"]`), a row in `desktop/docs/platform-checks.md`. Local gates: `cd desktop/apps/pistudiodesktop && npm test` 30 files / 410 passed (wave 7 gate); `node --test scripts/release/*-test.mjs` 60 passed.

Unverified until a runner has run: the Windows button texts "Skip intro" and "Continue", the tour item being disabled during the onboarding (O7), that `update-check` still passes. The new files are not formatted (oxfmt has no target there).

To unblock: push the branch, open a pull request, read the platform-check run on macOS and Windows, then move this task back to `backlog/` or `done/`.
