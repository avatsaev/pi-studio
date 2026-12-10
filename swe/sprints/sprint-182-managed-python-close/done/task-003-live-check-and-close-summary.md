# Task 003 — Live check and close — Summary

- **Sprint:** sprints/sprint-182-managed-python-close
- **Completed:** 2026-12-10
- **Status:** done

## What was implemented
`scripts/managed-python-check/` (README, `run.mjs`, `lib.mjs`, a local TLS proxy `mitm.mjs` with a throwaway CA for
the bad-hash, 404, 503 and missing-wheel cases, a process sampler, Debian and pydata Dockerfiles) and its run on
2026-12-10, recorded in `packages/server/docs/managed-python-live-results.md`. Also seen in the browser: Settings →
Extensions → Science shows "Python for plots: ready (Python 3.13.18)" on a production daemon that installed it in
3.4 s at start, and a real agent used `$PI_STUDIO_PYTHON` to run Matplotlib. Documents: root `AGENTS.md`,
`README.md`, `docker/README.md`, the Fern daemon-config page, spec status and TODO(verify), `swe/MAIN-SCOPE.md`
rows and open question, PLAN.md coverage row and open question.

## Files created / changed
- scripts/managed-python-check/* (new)
- packages/server/docs/managed-python-live-results.md (new)
- AGENTS.md, README.md, docker/README.md, fern/pages/configuration/daemon.mdx
- swe/features/managed-python.md, swe/MAIN-SCOPE.md, swe/sprints/PLAN.md

## Build & test results
Full gates once at the close of sprints 180–182: `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`,
`npm run fmt:check`, `cd desktop && cargo fmt --all --check && cargo xtask ci` (results in the sprint report).

## Acceptance criteria
- [x] Every § Acceptance criterion of the spec seen or explicitly marked not seen, with numbers
      (results file: Debian without Python, host Python, CentOS 7, offline, off switch, ten restarts, bad hash /
      non-archive / 404 / 503, missing wheel, sleeping probe, 20 list requests, 1 CPU / 1 GiB).
- [x] Full gates once.

## Follow-ups / TODO(verify)
- Not run: SIGKILL in the packages step, `host_busy`, an existing Science install updated to this daemon, a changed
  pinned set (cases exist in the harness), NFS home (no kernel modules here), macOS, `plot-standards` end to end in
  a container (no credential there; the same flow was seen on the host with a real model).
- Selecting Science again within 10 minutes of deselecting shows `failed` / `interrupted` with "The environment from
  the last install is no longer there." until the floor passes: correct by the spec's floor, but the message suits
  a lost folder, not a deliberate deselect.
- Known gaps from s181/t004: the daemon's own uv download ignores proxy variables; `interpreters/` is not pruned on
  a Python version change; macOS without the Xcode command line tools probes as `probe_failed`.
