# Task 001 — Version floor and the app's minimum daemon version

- **Sprint:** sprints/sprint-163-onboarding-close
- **Status:** done
- **Type:** chore
- **Area:** packages/* versions, desktop/crates/shell
- **Priority:** P1
- **Estimated size:** XS
- **Depends on:** sprint-159/task-005, sprint-159/task-006

## Goal
The committed version floor is raised to the release that will carry the pack changes, and
`MIN_CLI_VERSION` equals it, so the desktop release pins a daemon that has `science` and the uninstall.

## Context / why
`extension-packs-settings.md` E12, grill P11, P12. Release rules (root `AGENTS.md` § Release): raising
`MIN_CLI_VERSION` above the floor needs the floor raised in the same pull request.

## Scope references
- `swe/features/extension-packs-settings.md` E12
- `scripts/set-version.mjs` (`npm run version:set -- x.y.z`), `packages/server/package.json` (floor 0.0.134 at planning)
- `desktop/crates/shell/src/cli_answers.rs` (`MIN_CLI_VERSION` `:45`, 0.0.127 at planning), `desktop/crates/shell/src/page.rs` (its test asserting `minDaemonVersion`), `desktop/AGENTS.md` (`:50-52`), `desktop/docs/development.md` (`:104-107`)

## What to build
- Choose X = the patch after the highest version npm has for the five published packages at the time of this task (or the floor if higher); `npm run version:set -- X`.
- `MIN_CLI_VERSION = X`; update the `page.rs` assertion and any document that names the minimum.

## Acceptance criteria
- [ ] The eight lockstep `package.json` files, internal ranges, generated version files and the lock hold X.
- [ ] `boot.app.minDaemonVersion` is X.

## Test / verification plan
- `node --test 'scripts/release/*-test.mjs'`
- `npm run build && npm run typecheck`
- `cd desktop && cargo fmt --all && cargo xtask ci`

## Notes
`desktop/daemon-pin.json` is written by the release's pin step, not by hand.
