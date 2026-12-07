# Task 003 — The onboarding in place of the shell; persona screen; idle connection boot

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (shell, onboarding, daemons)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
When the host's stage is not `done`, `<Workbench>` renders the lazy-loaded onboarding instead of the shell;
nothing connects until a daemon is chosen; the persona screen works; the hand-over to the workbench clears
the Daemons dialog flag except on the D26 path.

## Context / why
Grill D17, D7; `desktop-onboarding.md` O9, O10, § 4 (persona), P16.

## Scope references
- `swe/features/desktop-onboarding.md` O9, O10, § 4, § 5, § Behavior (the page)
- `packages/workbench/src/shell/Workbench.tsx`, `WorkbenchBoot.tsx` (`BootSequence`: `useConnectionBoot`, `useResumeSignal`), `WorkspaceShell.tsx`
- `packages/workbench/src/hooks/use-connection.ts` (`bootConnection`), `features/daemons/daemons-store.ts` (`connectCurrent`, `open`), `daemon-lifecycle.ts` / `use-daemon-lifecycle.ts`
- Create `packages/workbench/src/features/onboarding/Onboarding.tsx` (+ `.module.css`), `PersonaStep.tsx`, `onboarding-store.ts` (the reducer of task-001 in a zustand store; the persona; the hand-over)

## What to build
- Gate in `Workbench`/`BootSequence`: with `onboarding` present and stage not `done`, render `<Onboarding>` (lazy) and keep `useConnectionBoot`, `useResumeSignal` and the lifecycle reactions idle until the store says a daemon is chosen (stage `existing`: after the persona screen).
- `Onboarding` frame: title, content, footer (Back, primary), `data-onboarding-step` on each step's root, focus to the title on entry, Enter and Alt+Left.
- `PersonaStep`: two cards as a radio group, "Coding" preselected.
- Hand-over: unmount the onboarding, mount the shell; `useDaemonsStore.open` cleared unless the flow ended on D26 (then set).
- No onboarding member (browser host) or stage `done`: today's behaviour, unchanged.

## Acceptance criteria
- [ ] The browser client and a desktop run with stage `done` render as before (existing shell tests and the snapshot tool unchanged).
- [ ] Desktop, `--onboarding --config-dir <new>`: the onboarding fills the window, `ui.inspect` shows no connection and the local state is never `downloading` while on the welcome and persona screens.
- [ ] Keyboard per P16 on these screens; usable at 480 × 320.

## Test / verification plan
- `npx vitest run packages/workbench/src/shell packages/workbench/src/features/onboarding`
- `npm run typecheck && npm run lint`
- Manual in the desktop app as above.
