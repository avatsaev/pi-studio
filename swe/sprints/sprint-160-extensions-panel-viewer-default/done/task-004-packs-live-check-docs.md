# Task 004 — Live check of packs and viewer default; documents

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Status:** done
- **Type:** test
- **Area:** server + workbench + docs
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-003, sprint-159/task-005, sprint-159/task-006

## Goal
The daemon and panel changes proven once against a real daemon with network, and every document that
states the old behaviour corrected.

## Context / why
`extension-packs-settings.md` § Acceptance (live and docs); `molecule-viewer-default.md` § Acceptance (docs).

## Scope references
- `swe/features/extension-packs-settings.md` § Acceptance criteria
- `swe/features/molecule-viewer-default.md` § Acceptance criteria
- Docs: `packages/server/AGENTS.md`, `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md`, `packages/workbench/AGENTS.md`, `packages/cli/README.md`, root `AGENTS.md` (§ Protocol overview: a bullet for the pack changes; the `viewer_settings_*` bullet's "Every degrade direction means *enabled*"), `docs/MOLVIEWER_DECOUPLING.md` § 4.4 (`:424-433`, `:467-468`, `:722`), `swe/features/preinstalled-extensions.md` (the "Open decision" and the acceptance criterion "no removals on deselect"), `fern/` pages that name packs or the molecule viewer default

## What to build
- Live, on a scratch `PI_STUDIO_HOME` with `npm start` (never the owner's daemon): `science` on installs pi-molagent (needs the repository readable, D9; if it is still private, use a host whose git can read it and say so); off removes it; a second window follows; the molecule viewer is off with no row and turns on from Settings → Viewers.
- Rewrite the documents above to the built behaviour; mark both specs' status lines "built" with the sprint numbers.

## Acceptance criteria
- [ ] The live steps pass and are recorded with their output in the summary.
- [ ] No document still says "no removals on deselect", "absent row = enabled" for the molecule viewer, or names a `molagent` pack.

## Test / verification plan
- `npm run build && npm run typecheck && npm run lint && npm test`
- `grep -rn "molagent" packages docs fern swe/features --include=*.md --include=*.ts --include=*.mdx` shows only the relay/app domains.
