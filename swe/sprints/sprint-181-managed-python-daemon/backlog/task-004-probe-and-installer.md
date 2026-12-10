# Task 004 — Server: the probe and the installer (`managed-python.ts`)

- **Sprint:** sprints/sprint-181-managed-python-daemon
- **Status:** backlog
- **Type:** feature
- **Area:** packages/server (`python/`)
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-002, task-003

## Goal
`ensure(reason)` leaves the host's Python alone when it has the three packages, and otherwise builds the
managed environment with uv under every limit of the spec; `remove()` and `status()` complete it.

## Context / why
D2, D3, P3, P4, P7, P10, P12, and § Load safety L1–L10. All process, download, clock and host figures are
injected so the unit tests run no uv.

## Scope references
- `swe/features/managed-python.md` § Behavior & algorithms (`ensure`), § The probe, § Limits, § Error handling
  & edge cases, § TODO(verify)
- New: `packages/server/src/python/managed-python.ts` (+ `.test.ts`)
- Task-002 (`python-set.ts`), task-003 (`install-state.ts`)
- The single binary's download-and-check code under `packages/server/src/update/` (HTTPS plus SHA-256; reuse
  rather than copy)

## What to build
- `ManagedPython` with injected `download`, `spawn`, `clock`, `host` (platform, arch, glibc, load, memory, free
  space), `isAlive`. Single flight inside the daemon.
- `ensure(reason)` exactly as the spec's pseudo-code:
  - ready from two file reads; `installing` from a live lock; a refused attempt returns the recorded failure;
  - the probe: `python3` with `importlib.util.find_spec`, 10 s, once per process, again on manual;
  - floors: glibc < 2.28 or an unknown target, under 1 GiB free, busy at `bootstrap`;
  - attempt recorded before the download; the lock with this daemon's pid and uv's;
  - steps `tool` (download, SHA-256, unpack), `python`, `packages` (`--require-hashes`, wheels only);
  - the import check (60 s); `.complete`; switch `current` by rename; remove other envs and `tmp/`.
- The uv spawn:
  - environment `UV_NO_BUILD=1`, `UV_CONCURRENT_DOWNLOADS=2`, `UV_CONCURRENT_INSTALLS=1`,
    `UV_CONCURRENT_BUILDS=1`, `UV_HTTP_TIMEOUT=30`, `UV_HTTP_RETRIES=2`, `UV_CACHE_DIR`,
    `UV_PYTHON_INSTALL_DIR` and `TMPDIR` inside `python/`, `UV_NO_CONFIG=1`, `UV_MANAGED_PYTHON=1`,
    `UV_REQUIRE_HASHES=1`, `UV_NO_PROGRESS=1`, no bytecode compilation; proxies kept;
  - its own process group, niceness 19;
  - output kept to its last 64 KiB, redacted;
  - 10 minutes per step and 20 in all, then SIGTERM to the group and SIGKILL 5 s later.
- On failure: stop the group, remove the partial env and `tmp/` once, record `reason`, `message` and `command`
  (the hand-run command), release the lock; an older `current` stays.
- `remove()`: removes `python/` whole (stops a running uv first). `status()`: memory only.
- `onChange(cb)`: at most five calls per attempt (three steps, the result, one spare).

## Out of scope
Wiring into the sync pass, the environment variable for Pi processes, the broadcast and the shutdown (task-005).

## Acceptance criteria
- [ ] Each branch of `ensure()`, including host / ready / installing-from-lock / refused / probe failed /
      unsupported / no space / busy / each failing step / success.
- [ ] The spawn's environment, process group and niceness asserted; the time limits stop the group.
- [ ] A hash mismatch executes nothing; a probe that hangs gives `probe_failed` after 10 s.
- [ ] A failing install with five concurrent `ensure` calls spawns uv once.
- [ ] A new `setId` builds beside the old env; `current` switches only after the import check.

## Test / verification plan
- `npx vitest run packages/server/src/python/`
- `npm run build:server`; scoped `npx oxfmt` and `npx oxlint`.
- Manual, in a throwaway `PI_STUDIO_HOME`: one real `ensure("manual")` on this machine; record time, sizes and
  file count in the summary (they feed s182/t002).
