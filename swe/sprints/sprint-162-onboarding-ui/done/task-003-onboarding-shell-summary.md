# Task 003 — The onboarding in place of the shell; persona screen; idle connection boot — Summary

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
- `Workbench` renders a lazy `Onboarding` while `getHost().onboarding?.current().stage` is `new` or `existing` (read once at mount: the host turns `done` at connection, before the provider and summary steps). No member, or `done`: `WorkbenchBoot` + `WorkspaceShell` exactly as before. While the onboarding shows, the boot hooks are not mounted, so nothing connects and no daemon starts (O10, D17). `useConnectionBoot` returns early when the connection is already `open`, so the shell's boot does not redial the onboarding's connection.
- `onboarding-store.ts` (zustand over the flow reducer): `flow` (persona, `exit`), idempotent `begin(stage)` (stage `existing` calls `connectCurrent()` once; `new` connects nothing), `dispatch`, `finishHost()` (`getHost().onboarding.finish()` once per run); on an exit it awaits `finishHost()`, clears `useDaemonsStore.open` (sets it on `"handover"`, D26) and sets `ended`; it hands over even if `finish()` rejects (the host then has not recorded done, so the next launch shows the onboarding again).
- `Onboarding.tsx`: `WelcomeScreens` for welcome-1..5 (`onStep` → repeated continue/back via `welcome-moves.ts`, `onFinish` → continue, `onSkip` → `skipIntro`); other steps through `STEP_COMPONENTS`. `StepFrame.tsx`: `data-onboarding-step`, title focused on entry, scrolling content, footer with Back and primary button, Enter and Alt+Left through pure `stepKeyAction`/`stepKeyTarget`. `PersonaStep.tsx`: two cards as a native radio group, "Coding" preselected. Daemon, provider and summary are `PendingStep` entries ("not available in this build yet", Continue disabled) in `onboarding-steps.tsx`, replaced by 162/t004 and t005 without touching the frame.

## Files created / changed
`packages/workbench/src/shell/Workbench.tsx`, `shell/onboarding-gate.ts` (+ test), `hooks/use-connection.ts`; `features/onboarding/{Onboarding.tsx,Onboarding.module.css,onboarding-store.ts,onboarding-store.test.ts,onboarding-steps.tsx,step-props.ts,StepFrame.tsx,StepFrame.module.css,PersonaStep.tsx,PersonaStep.module.css,step-keys.ts,step-keys.test.ts,welcome-moves.ts,welcome-moves.test.ts}`; `packages/workbench/AGENTS.md`, `README.md`.

## How it satisfies the scope
Deviation: for stage `existing` the dial happens in `begin` (at onboarding mount), because the flow model's existing stage starts in `connecting` and the reducer defers the D26 hand-over until the persona's Continue. Stage `new` connects nothing and starts no daemon. Moving the dial to after the persona screen is one call.

## Build & test results
Agent: `npx vitest run packages/workbench/src/shell packages/workbench/src/features/onboarding packages/workbench/src/design-tokens.test.ts packages/workbench/src/hooks packages/workbench/src/features/daemons` 34 files / 516 passed; `npx tsc -b packages/workbench` clean; oxlint/oxfmt clean.
Wave 6 gate (orchestrator): `npm run build` 0, `npm run typecheck` 0, `npm run lint` 0, `npm test` 360 files / 5345 passed; desktop app frontend `npm run check`, `npm test` (29 files / 401), `npm run build` ok. No desktop Rust changed in this wave, so `cargo xtask ci` was not re-run.

## Acceptance criteria
- [x] Browser client and stage `done` render as before (gate test; existing shell tests pass)
- [ ] (live) Desktop `--onboarding --config-dir <new>`: fills the window, no connection, local state never `downloading` on welcome and persona; keyboard per P16 and layout at 480 × 320; hand-over mounts the shell without redialing: carried into 163/t002

## Follow-ups / TODO(verify)
Until 162/t004 and t005 land a real run stops at the daemon step. The boot hooks (`useViewerSettingsBoot` etc.) are not mounted during the onboarding, so t004/t005 must hydrate the viewer settings store themselves.
