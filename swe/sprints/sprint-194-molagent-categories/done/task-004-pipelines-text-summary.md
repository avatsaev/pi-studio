# Task 004 — pi-molagent: pipelines need no Gaussian skill's instructions — Summary

- **Sprint:** sprints/sprint-194-molagent-categories
- **Completed:** 2026-12-15
- **Status:** done

## What was implemented
In `packs/force-fields/opls/dihedral-fit-pipeline/SKILL.md` every sentence that sent the agent to gaussian-scan / gaussian-scan-analysis (steps 4–5, the layout table row, the error-table line) now states the fact needed (what the setup prints, what the collect mode reads, report the message and the end of `scan_relaxed_scan.log` and `slurm-*.out`). In `dft-charges-v2/SKILL.md` step 4 the reference to gaussian-input-builder's script is replaced by what it runs and where `build_com.report` / `build_com.job.out` hold the result. Script calls through `$MOLAGENT_SKILLS` unchanged; the scripts' own printed strings stay literal.

## Files changed
The two `SKILL.md` files only; no test pinned the changed lines.

## Build & test results
```
node test/skills/dft-charges-v2/check.mjs          7 passed, 0 failed
node test/skills/dihedral-fit-pipeline/check.mjs   7 passed, 0 failed
```
Wave gate, pi-molagent (branch skill-categories): `node --experimental-strip-types test/acceptance.mjs` 258 passed, 0 failed; `node --experimental-strip-types test/release/run.mjs` 33 passed, 0 failed; `npx tsc --noEmit -p .` 15 errors before and after (pre-existing, none introduced).

## Acceptance criteria
- [x] No sentence of the two files asks the agent to read a quantum-chemistry skill.
- [x] Their skill checks pass.
