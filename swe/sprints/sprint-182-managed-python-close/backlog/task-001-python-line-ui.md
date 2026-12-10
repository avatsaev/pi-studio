# Task 001 — Workbench: the "Python for plots" line

- **Sprint:** sprints/sprint-182-managed-python-close
- **Status:** backlog
- **Type:** feature
- **Area:** packages/workbench (extensions, onboarding)
- **Priority:** P1
- **Estimated size:** S
- **Depends on:** sprint-181/task-001

## Goal
Settings → Extensions shows the Science pack's Python state under its packages, with **Try again** on a
failure, and the onboarding summary shows the same line.

## Context / why
D4 (progress visible on the Science row). The re-list on `prerequisite` must not refetch Pi packages (L2).

## Scope references
- `swe/features/managed-python.md` § Workbench (Settings → Extensions), L2, L12
- `packages/workbench/src/features/extensions/ExtensionsPanel.tsx` (`PackGroup`, around line 206),
  `extensions-layout.ts`, `use-extension-packs.ts`, `use-pi-packages.ts`
- `packages/workbench/src/features/onboarding/SummaryStep.tsx`, `pack-install.ts`, `pack-install-store.ts`
- The settings mockup in this conversation's record (2026-12-10): one line under the pack's packages

## What to build
- Pure `prerequisiteLine(p)`: the five texts of the spec's table (`host` with path, `installing` with
  "step N of 3", `ready` with version, `failed` with message, command and `retryAt`, `off`).
- In `PackGroup`, below the package rows of a pack with prerequisites: the line; the spinner while installing;
  for `failed`, the command in a copyable code field and **Try again** (a manual sync, disabled while one runs).
- `use-pi-packages.ts` skips its refetch on `reason: "prerequisite"`; `use-extension-packs.ts` re-lists.
- Onboarding summary: the same line under the Science pack's state; its "Retry" on a failed pack also covers
  this.
- `packages/workbench/AGENTS.md`: the line and the no-refetch rule.

## Acceptance criteria
- [ ] Unit: the line per state; no package refetch on `prerequisite`.
- [ ] Browser (dev daemon with the list answer patched to each state, or task-003's container daemon): each
      of the five states renders; a second client updates without reload.

## Test / verification plan
- `npx vitest run packages/workbench/src/features/extensions/ packages/workbench/src/features/onboarding/`
- Scoped `npx oxfmt` and `npx oxlint`.
