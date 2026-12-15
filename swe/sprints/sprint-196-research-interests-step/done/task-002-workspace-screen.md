# Task 002 — Workspace screen: texts and icons

- **Sprint:** sprints/sprint-196-research-interests-step
- **Status:** done
- **Type:** feature
- **Area:** workbench (onboarding)
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** none

## Goal
The persona screen reads as R11: "Choose your workspace", the new card texts, an icon above each title.

## Scope references
- `swe/features/desktop-onboarding.md` § 4 (persona cards), R11
- `packages/workbench/src/features/onboarding/PersonaStep.tsx`, `PersonaStep.module.css`
- `packages/ui-library` icon set (a code icon; an atom icon, added as an inline SVG icon if the set has none)

## What to build
- Title "Choose your workspace"; radio group label "Your workspace".
- Cards: "Coding" — "AI-assisted software development and general-purpose coding."; "Computational Chemistry -
  MolAgent" — "AI-assisted molecular simulations, computational chemistry and materials research."
- A small icon above each title (decorative, `aria-hidden`), token colours, no layout change otherwise.

## Acceptance criteria
- [ ] The screen shows the texts and icons; Back, Continue, the default and keyboard selection unchanged.

## Test / verification plan
- `npm run build:workbench`, `npx oxlint <changed files>`; visual check in task-004.
