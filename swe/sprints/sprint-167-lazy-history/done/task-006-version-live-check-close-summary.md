# Task 006 — Version floor, live check with measurements, documents, spec close — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
- Version: verified, nothing bumped. The eight lockstep `package.json` files, the internal `^0.0.141` ranges of the
  published packages, the three `version.generated.ts`, the eight lock entries and the `@av-pi-studio/*` lock ranges hold
  0.0.141; `MIN_CLI_VERSION` is 0.0.141 and `daemons::min_daemon_version()` (the boot snapshot's
  `app.minDaemonVersion`) returns it (pinned by tests in `daemons.rs`, `page.rs`). `npm run version:set` refuses an
  equal version (it must be higher), so it was checked by inspection.
- Live run on a throwaway home against baseline `c94b37e1` (worktree): `packages/server/docs/lazy-history-live-results.md`
  holds steps 1–8 with the commands, the baseline, the planning numbers beside the new ones, and the findings.
- Documents: root `AGENTS.md` (fork reset text, new "Lazy history" bullet, agent-record layout), `packages/server/AGENTS.md`
  (removed the "No idle eviction" statement), `packages/workbench/AGENTS.md` (resync is statuses only),
  `swe/features/timeline-streaming.md` (§ Client sync planning, § Data & Persistence, error table, acceptance),
  `swe/features/daemon-performance.md` (Part C ticked with the live numbers; sprint-167 TODO(verify) items answered).
  `README.md`, `packages/*/README.md`, `packages/client|protocol/AGENTS.md`, `agent-todos.md` and
  `single-binary-daemon.md`: nothing documented there was stale (tasks 001–005 had updated them).

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/docs/lazy-history-live-results.md` | created |
| `AGENTS.md`, `packages/server/AGENTS.md`, `packages/workbench/AGENTS.md`, `swe/features/timeline-streaming.md`, `swe/features/daemon-performance.md` | modified (see above) |
| `swe/sprints/sprint-167-lazy-history/done/task-006-*` | task moved, this summary |

No code changed; no defect fixed (the findings below are not small regressions with an obvious local fix).

## Build & test results
```
$ cd desktop && cargo fmt --all && cargo xtask ci
CI summary: all 8 steps passed (fmt, web 30 files/411 tests, clippy, layers, test 1776 passed/3 skipped, panic_hunt, doctest, wasm)
```
Live (WebKit headless, vite dev, real Pi, 13.2 MB / 9,013-item conversation, five agents), before -> after:
connect 68 requests (50 fetches) / 12.39 MB -> 22 (0 fetches) / 26 KB; sidebar complete 277-293 ms -> 23-28 ms;
daemon event-loop max 33-38 ms -> 5-6 ms (connect), 31.5 -> 13.8-19.2 ms (open), 30.1 -> 4.5 ms (turn end);
open 83 ms (all loaded) -> 165 ms for 100 items; first message 90 pages / 4.6 s; reconnect 63 requests / 12.39 MB -> 16 / 7.3 KB;
memory: Pi 5 -> 0 after ~1 min, timelines evicted 660 s after the Pi sessions closed (heap 55.3 -> 42.1 MB); binary open 207 ms.
Not run: the full sprint gate (orchestrator), the desktop window (no display), macOS/Windows.

## Acceptance criteria
- [x] The results file holds steps 1–8 with numbers and the baseline.
- [x] Lockstep versions, ranges, generated files, lock and `boot.app.minDaemonVersion` hold 0.0.141.
- [x] No document describes a whole-history fetch at connect or a synchronous session-file read as current behaviour
      (grep of the listed documents; fixed the three stale places).
- [ ] The spec's status line says built: left to the orchestrator (Sprint166Live's results file did not exist yet);
      Part C is ticked. Proposed text below.

## Follow-ups / TODO(verify)
- Findings for the owner (in the results file): (1) the worker's ~300 ms cold start makes the first conversation of a
  connect appear ~55 ms later than before (665 vs 610 ms); (2) idle daemon resident size rests 25 MiB above the old one;
  (3) a failed session whose tab was never opened loses its reason line in the sidebar (wire or workbench decision);
  (4) the 13 MB conversation is synthetic (real session extended through `SessionManager`, plus a compaction).
- PLAN.md open questions to add: findings 1–3. Proposed spec status line: "built 2026-12-07 (sprints 165–167). Checked
  live on Linux: Part C in full (`packages/server/docs/lazy-history-live-results.md`); Parts A and B per their results
  files; not checked: the desktop window (no display), macOS, Windows."
