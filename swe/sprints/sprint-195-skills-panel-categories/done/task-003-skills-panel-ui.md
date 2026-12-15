# Task 003 — SkillsPanel: category rows, lock, switches, "No skills yet."

- **Sprint:** sprints/sprint-195-skills-panel-categories
- **Status:** done
- **Type:** feature
- **Area:** workbench (skills), ui-library primitives
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** task-001, task-002

## Goal
Settings → Skills renders a package's categories as in the spec's layout (and the mockup shown to the owner on
2026-12-15).

## Scope references
- `swe/features/skill-categories.md` § Settings → Skills
- `packages/workbench/src/features/skills/SkillsPanel.tsx`, `SkillsPanel.module.css` (groups, rows, `handleRowToggle`)
- `packages/ui-library` (switch, icon set; `piui-` primitives)

## What to build
- Inside a package group with `categories`: one row per category (expand arrow only when expandable; label; count
  text when not expanded; a lock icon for `always`, a switch otherwise); expanded rows show the category's skills
  with today's skill row (toggle, badges, description) indented under a guide line; "No skills yet." in muted
  italics for an enabled empty category; "Other skills" after the categories when present.
- Expansion is component state, collapsed by default; switching a category off collapses it.
- Remove the curated confirmation from `handleRowToggle` and its state.
- Design tokens only (font sizes in `rem`, no literal colours); long labels ellipsized.

## Acceptance criteria
- [ ] The panel shows the mockup's states against a daemon with a categories fixture (verified in task-004).
- [ ] Packages without categories and the Pi skills / Agent Skills groups render as before.
- [ ] `npm run lint` clean for the changed files.

## Test / verification plan
- `npm run build:workbench`, `npm run typecheck`, `npx oxlint <changed files>`
- Visual check in task-004.
