# Task 002 — Welcome screens, placeholder images, the tour replay

- **Sprint:** sprints/sprint-162-onboarding-ui
- **Status:** done
- **Type:** feature
- **Area:** packages/workbench (onboarding), desktop/ATTRIBUTION.md
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-161/task-001, sprint-161/task-005

## Goal
Five welcome screens (headline, image, text, dots, "Skip intro") with placeholder WebP images under a
tested size budget, and a modal replay of them opened by the host's tour request.

## Context / why
Grill D2, D4, D18, D23, D24, P16, P17; `desktop-onboarding.md` § 4 (welcome topics, media), O16.

## Scope references
- `swe/features/desktop-onboarding.md` § 4, § 5, O16, § Behavior (the tour replay)
- `desktop/ATTRIBUTION.md` (rule 9 of `desktop/AGENTS.md`), CSP in `desktop/apps/pistudiodesktop/src-tauri/tauri.conf.json` (`img-src 'self' data: blob:` — bundled files are fine)
- Create under `packages/workbench/src/features/onboarding/`: `welcome-screens.ts` (topics, texts, image imports, alt text), `WelcomeScreens.tsx`, `WelcomeTour.tsx`, `assets/welcome-<n>.webp`, `welcome-assets.test.ts`
- UI primitives from `@av-pi-studio/ui-library` (Dialog, Button)

## What to build
- Data module with the five topics of § 4 (placeholder texts); generated placeholder stills (1440 × 810, a title on a token-coloured field, each well under 400 KiB). Optional `animated` per screen; shown only without `prefers-reduced-motion: reduce`.
- `WelcomeScreens`: dots, ←/→, Continue / "Get started", "Skip intro"; a broken image keeps its box; layout at 480 × 320 scrolls.
- `WelcomeTour`: a modal over the workbench using `WelcomeScreens`, closes on Esc, Close or "Get started"; opened from `getHost().onboarding?.onTourRequest` (mounted in the shell; no-op without the member).
- Test: every file in `assets/` ≤ 400 KiB, total ≤ 2 MiB.
- `ATTRIBUTION.md`: a row for the onboarding images (the project's own).

## Acceptance criteria
- [ ] Size test passes and fails when a file exceeds the budget (proved once by a temporary large file, not committed).
- [ ] In the desktop app, Help → "Show the Welcome Tour" (after finish) opens the five screens over the workbench and leaves the connection open.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/onboarding`
- `npm run typecheck && npm run lint`
- Manual in the desktop app (task-004 of sprint-161 provides the menu item).

## Notes
The onboarding code is lazy-loaded so the browser bundle does not load it; the images still land in the
web build's assets, which the budget bounds.
