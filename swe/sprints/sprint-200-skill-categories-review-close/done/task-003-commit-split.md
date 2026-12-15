# Task 003 — Split the branch into layered commits

- **Sprint:** sprints/sprint-200-skill-categories-review-close
- **Status:** done
- **Type:** chore
- **Area:** git (branch `skill-categories`)
- **Priority:** P2
- **Estimated size:** XS
- **Depends on:** task-002

## Goal
Review finding 15: the PR is one commit of 145 files. Re-cut the branch so each layer can be reviewed and reverted
alone, with identical final content.

## What to do
- Soft-reset the branch onto `origin/main` and commit by layer: (1) specs and plan (`swe/`); (2) protocol + client;
  (3) server (incl. live results); (4) workbench + desktop frontend; (5) repo docs, fern, changelog fragments.
  Each commit must build (`npm run build` + `npm run typecheck` at commits 2–4).
- The final tree is byte-identical to the pre-split tree (`git diff <old-head> HEAD` empty).
- **Not pushed**: the remote PR needs a force push, which the owner does.

## Acceptance criteria
- [ ] `git diff <pre-split head> HEAD` is empty; five commits on top of `origin/main`.
