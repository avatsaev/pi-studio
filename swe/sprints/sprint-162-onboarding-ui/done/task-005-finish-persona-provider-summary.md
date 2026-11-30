# Task 005 — Finish at connection, the persona applied, provider step, summary, the pack toast

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (onboarding, provider auth, extensions)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-003, task-004, sprint-160/task-001, sprint-160/task-002, sprint-159/task-002

## Goal
When the chosen daemon connects, the onboarding records "done", applies "Scientist" in the background,
shows the provider step when needed, and ends with a summary; a pack install that settles later gives a
toast.

## Context / why
Grill D5, D11, D13, D16, D26, P5–P7; `desktop-onboarding.md` O6, O12, § Behavior (on open, provider step,
apply, pack state), C1.

## Scope references
- `swe/features/desktop-onboarding.md` O6, O12, C1, § 4 (provider, summary), § Behavior
- `packages/workbench/src/features/provider-auth/ModelProvidersPanel.tsx`, `LoginDialog.tsx` (mounted only in `SettingsDialog.tsx:141` today), `provider-auth-store.ts`, `hooks/use-provider-auth-list.ts`
- `packages/workbench/src/viewer-plugins/viewer-settings-store.ts` (`setEnabled`)
- `packages/workbench/src/features/extensions/extensions-presentation.ts` (`packState`, sprint-160/task-002)
- `packages/workbench/src/features/connection/outdated-daemon.ts` (C1's warning text)
- Toast store used by `use-outdated-daemon-notice.ts`
- Create `features/onboarding/ProviderStep.tsx`, `SummaryStep.tsx`, `pack-install-store.ts`

## What to build
- On `open` with `server_info` for the chosen daemon: `onboarding.finish()` (O6); on D26 `finish()` at hand-over.
- Persona: `scientist` → `setEnabled("molviewer", true)` then `setExtensionPacks([...selected, "science"])` held in `pack-install-store` (outlives the onboarding). `coding` → nothing.
- Provider step per task-001's rule: `ModelProvidersPanel` plus its own `LoginDialog`; Continue once a provider is configured; Skip; a list error shows with Skip.
- Summary: daemon name, kind, version (C1's outdated warning when below `app.minDaemonVersion`), provider state, the pack's `packState` with Retry (`syncExtensionPacks`) on failure.
- When the pack request settles after the hand-over: a toast (installed / could not install) with "Open Settings" opening the Extensions category.

## Acceptance criteria
- [ ] "Scientist" against a scratch `npm start` daemon: the selection gains `science`, the viewer is on, the provider step appears before the install ends; an install failure (repository unreachable) still leaves the viewer on and offers Retry.
- [ ] "Coding": no viewer or pack request is sent (checked in the daemon log or by `ui.inspect`'s connection counters).
- [ ] With a configured provider the step is skipped; without one it shows and Skip works.
- [ ] A quit after the connection shows no onboarding at the next launch; a pack install still running at quit finishes on the daemon.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`
- `npm run typecheck && npm run lint`
- Manual in the desktop app against scratch daemons.
