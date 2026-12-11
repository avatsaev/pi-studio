# Task 007 — Live check with real Pi in a browser and the desktop app; gates; spec close — Summary

- **Sprint:** sprints/sprint-184-steering-queue-controls
- **Completed:** 2026-12-11
- **Status:** done

## What was implemented
No code changed: the live check found no bug. A throwaway daemon from this checkout (own `PI_STUDIO_HOME` and Pi
home, only the `litellm` `api_key` entry copied) ran real Pi 1.8.0; the web client ran in two headless WebKit tabs
as windows A and B; the SDK drove the races. A daemon built from the pre-sprint HEAD served the before/after and
old-daemon checks.

## Files created / changed
| File | Change |
|------|--------|
| `packages/server/docs/steering-controls-live-results.md` | created: what ran, what was seen, timings, not run |
| `swe/features/steering-queue-controls.md` | status line, criteria ticked, TODO(verify) answered |

## How it satisfies the scope
| # | Criterion | Evidence |
|---|---|---|
| 1 | Edit | composer `Q2…\n\nmy earlier draft` with both images in order; row gone in window B; Q2 absent from Pi's session file; answer 2 ms |
| 2 | Edit middle of three | Q1 and Q3 delivered once each, in order, with images |
| 3 | Send now in a bash call | "(canceled)" 101 ms after the click; answer 6–11 ms; the others delivered once |
| 4 | Send now on an idle agent with a leftover queue | no `turn_canceled`, ran as a prompt (SDK) |
| 5 | Send all now, 3 queued | bar "3 queued" (absent with one); prompt + first queued in one request, then one per step |
| 6 | Already delivered | `not_queued` ×3 (SDK); two "This message was already sent." toasts in the browser |
| 7 | Second window | chips, buttons and bar in B; actions in either window update the other |
| 8 | Stop then Send | pre-sprint daemon 2 rows, this build 1 row |
| 9 | Handled steer | row retracted 1 ms after it appeared; absent from Pi's session file |
| 10 | Old daemon | chips only; no Edit, Send now or bar |

TODO(verify) answered: Pi's `queue_update` arrives before its answer to the same steer (`steer`, `/skill:`,
`follow_up`); finding 3 is real (only when Stop lands while the model writes); a real Pi cancels in about 5 ms, no
`cancel_timeout` in 5 runs including a command ignoring `INT`/`TERM`/`HUP`; a `/skill:` steer matches Pi's expanded
form and Edit returns the typed text. Also seen: `compacting` refusals, an extension-queued string put back as text
and never targeted, the idle reaper keeping an agent with a queued steer.

Not run: the desktop window (another live check owned the app; the workbench is shared and the desktop gate builds
it), Chromium, macOS, Windows, a Pi crash with a queued message, `steeringMode: "all"`, the in-daemon race between the
request and `clear_queue`.

## Build & test results
```
$ npm run build            -> success
$ npm run typecheck        -> success
$ npm run lint             -> 0 errors (pre-existing warnings only)
$ npm run fmt:check        -> all files formatted
$ npm test                 -> 455 files, 7040 tests passed
$ cd desktop && cargo fmt --all && cargo xtask ci -> all 8 steps passed
```

## Follow-ups
- A steer Pi rejects (an extension command typed during a turn) answers `rpc_error` and keeps a user row the model never
  got; the spec keeps today's behavior. Carried in PLAN.md § Open questions.
- Screenshots (30) are kept out of the repository (`/tmp/s184t007-shots/`).
