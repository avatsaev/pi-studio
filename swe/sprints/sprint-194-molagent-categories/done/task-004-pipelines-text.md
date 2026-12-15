# Task 004 — pi-molagent: force-field pipelines need no Gaussian skill's instructions

- **Sprint:** sprints/sprint-194-molagent-categories
- **Status:** done
- **Type:** docs
- **Area:** pi-molagent (`../pi-molagent`, branch `skill-categories`)
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** none

## Goal
`dihedral-fit-pipeline` and `dft-charges-v2` run with Quantum chemistry and DFT switched off.

## Scope references
- `swe/notes/molagent-onboarding-skill-categories-pm.md` § 6
- `../pi-molagent/packs/force-fields/opls/dihedral-fit-pipeline/SKILL.md` (steps 4–5, the error table line
  "gaussian-scan's or gaussian-scan-analysis's Results name the cause")
- `../pi-molagent/packs/force-fields/opls/dft-charges-v2/SKILL.md` (step 4)
- `../pi-molagent/test/skills/` (checks that pin these texts)

## What to build
- Read both `SKILL.md` files whole; every instruction that sends the agent to another category's skill (read its
  Results, follow its steps) is replaced by the facts the pipeline needs (what to report, where the log is).
  Script calls through `$MOLAGENT_SKILLS` stay: the skill view holds every skill on disk.
- Update any check under `test/skills/` that pins the changed lines.

## Acceptance criteria
- [ ] No sentence of the two files asks the agent to read a quantum-chemistry skill.
- [ ] Their skill checks pass.

## Test / verification plan
- In `../pi-molagent`: the two skills' checks under `test/skills/`, `node test/release/check.mjs`.
