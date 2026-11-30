# Task 002 — Extensions presentation: statuses and report lines

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (extensions)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-159/task-001

## Goal
A pure, tested module turns pack data into what the panel and the onboarding show: status labels and tones,
report lines, the automatic-install note, and a pack's overall state.

## Context / why
`extension-packs-settings.md` § Public contract 3–4. The onboarding's summary (s162/t005) uses the same
pack-state words, so it lives in one module.

## Scope references
- `swe/features/extension-packs-settings.md` § Public contract 3 (status table), 4 (panel)
- `swe/features/desktop-onboarding.md` § Behavior ("pack state for the summary and the toast")
- Create `packages/workbench/src/features/extensions/extensions-presentation.ts` (+ `.test.ts`)
- Precedent: `packages/workbench/src/features/provider-auth/` presentation modules; `packages/cli/src/extensions-commands.ts` (`renderSyncReport`) for wording

## What to build
- `statusView(status) → { label, tone }` over the nine statuses of § 3 plus verbatim passthrough for unknown strings.
- `reportLines(report)` → installed / removed / kept / failure lines (failure: source, pack, action, reason, first line of message).
- `packState(pack, response, inFlight)` → `installing | installed | not_installed_auto_off | failed{reason} | off`, the rule of the onboarding spec's "pack state" block.
- `autoSyncNote(autoSync)`, `lastSyncLine(lastSync, now)`.

## Acceptance criteria
- [ ] Every status of § 3 maps to its label; an unknown one passes through with the neutral tone.
- [ ] `packState` covers in flight, all installed, autoSync off with pending entries, `ok:false` (e.g. "unknown pack: science"), a report failure for the pack, and an RPC error.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/extensions`
