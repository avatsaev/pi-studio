# Task 005 — Finish at connection, the persona applied, provider step, summary, the pack toast — Summary

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Completed:** 2026-11-30
- **Status:** done (code and unit tests; the live criteria are carried into 163/t002)

## What was implemented
- `persona-apply.ts`: `personaDue(flow)`, `applyPersonaWhenConnected(persona, daemonId)` once per run (waits for an open connection to that registry entry); "Scientist" hydrates the viewer store (the boot hook is not mounted), `setEnabled("molviewer", true)` (skipped without the capability or when already on), then starts the pack request; "Coding" sends nothing; `endPersonaRun` (on a D26 hand-over the Scientist choice waits for that daemon to connect later in the run); `resetPersonaRun` from `begin`. `finishHost()` stays in `useDaemonFollower`'s connected branch (162/t004); the follower gained one effect calling `applyPersonaWhenConnected`.
- `pack-install-store.ts` (module-level zustand store, reset per run, outlives the onboarding): `start` lists the selection, sends `setExtensionPacks([...selected, "science"])` via `packSelectionWith` (nothing if `science` is already selected); `retry` runs `syncExtensionPacks`; answers of an earlier run are dropped; a request that settles after the onboarding ended gives a toast (installed / could not install) with "Open Settings" opening the Extensions category.
- Provider step: skipped when the daemon has no provider login or a credential (`providerStepShows`); otherwise mounts `ModelProvidersPanel` and its own `LoginDialog`; Continue once a provider is configured, Skip always; a list error shows with Skip; a login in flight is cancelled when leaving.
- Summary step: daemon name, kind, version; provider line; for Scientist the pack's `packState` line with Retry on failure; the outdated-daemon warning (C1) through `outdatedDaemonNotice(app.minDaemonVersion, version)`; "Start using Pi Studio" dispatches `finish`.
- `ui-store` gained `settingsCategory` and `openSettingsAt(category)`; `SettingsDialog` reads it at mount and on change (`openSettings()` unchanged).

## Files created / changed
All under `packages/workbench/src/`: `features/onboarding/{persona-apply.ts,pack-install-store.ts,pack-install.ts,provider-step.ts,summary-step.ts,ProviderStep.tsx,ProviderStep.module.css,SummaryStep.tsx,SummaryStep.module.css}` with `.test.ts` files for the pure ones, `onboarding-steps.tsx` (real provider/summary entries, `pendingStep` removed), `use-daemon-step.ts`, `onboarding-store.ts`, `stores/ui-store.ts`, `features/settings/SettingsDialog.tsx`; `packages/workbench/AGENTS.md`.

## How it satisfies the scope
The persona is applied when the persona step is behind the user, not at the connect moment: on the existing stage the connection opens during the welcome screens, before the persona is chosen. `openSettingsAt` is a separate action so `useSettingsDialog().openSettings` can still be passed straight to `onClick`. A daemon without the viewer-settings capability skips the viewer request to avoid an error toast.

## Build & test results
Agent: `npx vitest run packages/workbench/src/features/{onboarding,provider-auth,extensions,settings} …/shell …/stores design-tokens.test.ts` 35 files / 543 passed; `npx tsc -b packages/workbench` clean; oxlint, `oxfmt --check` clean.
Wave 8 gate (orchestrator): `npm run build` 0, `typecheck` 0, `lint` 0, `npm test` 366 files / 5421 passed; desktop app frontend `npm run check`, `npm test` (30 / 410), `npm run build` ok.

## Acceptance criteria
- [ ] (live) "Scientist": `science` added, viewer on, provider step before the install ends; install failure leaves the viewer on and offers Retry: carried into 163/t002
- [ ] (live) "Coding" sends no viewer or pack request: carried into 163/t002 (unit-verified: no client call)
- [ ] (live) provider step skipped with a credential, shown with working Skip without one: carried into 163/t002 (rule unit-verified over `true`/`false`/`"unknown"`/no capability/empty list/pending/error)
- [ ] (live) quit after the connection shows no onboarding next launch; a running install finishes on the daemon: carried into 163/t002

## Follow-ups / TODO(verify)
Live: the toast's "Open Settings" lands on Extensions when the shell was never opened to Settings; Enter on a `LoginDialog` button inside the provider step; re-requesting the same `"extensions"` category without closing Settings in between does not re-select it (minor, unhandled).
