# Task 003 — Managed Python: live check in containers; documents; spec close

- **Sprint:** sprints/sprint-182-managed-python-close
- **Status:** backlog
- **Type:** test
- **Area:** scripts, server docs, root docs, fern, swe
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, task-002

## Goal
The install, its failures and its load limits are seen on real hosts, never on the developer's own
`PI_STUDIO_HOME`, and every document says what was built.

## Context / why
D9: the failure paths are the point. Same practice as `scripts/daemon-update-check/` and
`scripts/binary-update-check/` (containers, a local file server for bad cases).

## Scope references
- `swe/features/managed-python.md` § Acceptance criteria, § Test plan (Live), § TODO(verify), § Load safety
- `scripts/binary-update-check/`, `scripts/binary-container-check.sh` (patterns)

## What to build
- `scripts/managed-python-check/` with a README:
  - Debian 12 without Python;
  - one with numpy, pandas and Matplotlib;
  - CentOS 7 (glibc 2.17);
  - one without a network;
  - one limited to 1 CPU and 1 GiB with its home folder on NFS;
  - a local file server for the bad-hash and missing-wheel cases.
  Each runs a built daemon (npm build or the single binary) in a throwaway home.
- Cases:
  - every acceptance criterion of the spec, including ten restarts within the hour (one download), SIGKILL
    during the packages step, a probe that sleeps, busy at start, the off switch, 20 list requests during an
    install, and an updated existing Science install;
  - macOS on the owner's or a CI machine if available, else marked not seen.
- Measure: download and disk size, file count, install time, uv's peak memory and process count, niceness of
  uv's children.
- End to end with task-002: `plot-standards` builds and shows a figure in the Debian container with no Python.
- Results in `packages/server/docs/managed-python-live-results.md`, with the TODO(verify) answers.
- Documents:
  - root `AGENTS.md` (§ Persistence layout `python/`, § Daemon configuration `PI_STUDIO_MANAGED_PYTHON`,
    § Protocol overview extension packs bullet);
  - `packages/server/AGENTS.md`, `README.md`, `docker/README.md` (the environment lands in the home volume);
  - the Fern daemon-config page;
  - spec status, `swe/MAIN-SCOPE.md` rows and the open-questions entry, PLAN.md coverage row → built.

## Acceptance criteria
- [ ] Every § Acceptance criterion of the spec seen or explicitly marked not seen, with numbers.
- [ ] Full gates once: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run fmt:check`,
      and `cd desktop && cargo fmt --all && cargo xtask ci`.

## Test / verification plan
- The container script above; the full gates once at sprint end.
