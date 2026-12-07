# Task 005 — Workbench: older pages load when the user scrolls up — Summary

- **Sprint:** sprints/sprint-167-lazy-history
- **Completed:** 2026-12-07
- **Status:** done

## What was implemented
Scrolling to within 600 px of the top of a chat whose window has `hasOlder` requests the page before
it; the page is prepended through task-003's `prependPage`, and the text the user was reading does not
move. There is no scroll-offset code: the virtualizer (`getItemKey` = row id, `anchorTo: "end"`)
re-anchors on the first visible item when keys appear above it, and the window keeps held rows' ids
and identity. The browser check below proves it.

- `features/chat/older-pages.ts` (pure + one async function): `shouldRequestOlderPage` (true only if
  `hasOlder`, status `idle`, `clientHeight > 0`, `scrollTop <= 600`); `loadOlderPage(client, sessionId)`
  → `"applied" | "stale" | "failed" | "none"`. It fetches
  `{direction: "before", cursor: String(seqStart), limit: 100}` and calls `prependPage(…, before)`.
  A page whose `timelineId` differs refreshes the window with a temporary `timeline.subscribe`
  (`onSnapshot` → `applySnapshot`).
- `features/chat/use-older-pages.ts`: passive `scroll` listener, one request at a time (`statusRef`),
  `failed` goes back to idle only when the window's `timelineId`/`seqStart` changes or on `retry` — no loop.
- `Timeline.tsx` / `.module.css`: overlay row at the top ("Loading earlier messages…", or
  "Couldn't load earlier messages." + Retry). It is absolutely positioned, so it is never the anchor.
- Mock provider recipe `#stream long` (`packages/server/.../mock/stream-script.ts`, 600 rounds ≈ 1,203
  items per turn), documented in `packages/server/AGENTS.md`.

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/src/features/chat/older-pages.ts` | created |
| `packages/workbench/src/features/chat/older-pages.test.ts` | created (10 tests) |
| `packages/workbench/src/features/chat/use-older-pages.ts` | created |
| `packages/workbench/src/features/chat/Timeline.tsx`, `Timeline.module.css` | modified |
| `packages/workbench/AGENTS.md` | layout entry + invariant "Older pages load on scroll" |
| `packages/server/src/agent/providers/mock/stream-script.ts`, `.test.ts` | `#stream long` recipe |
| `packages/server/AGENTS.md` | documents `#stream long` |

`packages/workbench/README.md`: nothing changed (it does not describe timeline loading).

## How it satisfies the scope
- Decision function: `older-pages.test.ts` covers requests near the top with `hasOlder`, never while
  loading/failed, never without `hasOlder`, never in a hidden (0-height) tab.
- Stale rule: `loadOlderPage` tests — window replaced in flight → page dropped; other `timelineId` →
  dropped + window refreshed; fetch failure → `"failed"`. The `before !== seqStart` rule itself is
  property-tested in `timeline/window.test.ts` (task-003).
- Browser check (omp's headless browser is **WebKit**, not Chromium; the task said Chromium), against a
  throwaway dev daemon (`PI_STUDIO_HOME`/Pi home under `mktemp -d`, port 16801) and `vite` on :5173
  (the dev daemon only allows that origin), 1,203-item conversation from `#stream long`, real wheel
  input, a 4 ms sampler on the DOM element under a fixed point of the scroller:
  - 11 successive prepends (each ≈ 15.6 k px of estimated height) from the newest page up to the first
    message ("You · #stream long"): for each, the row under the pointer was the **same element**,
    `dTop = 0`, `maxJump = 0` over ~200 samples; `scrollTop` rose by exactly the prepended height. The
    12th scroll made no request (`hasOlder` false, no status row).
  - Answer streaming while reading old history: sent `#stream long` from the composer (the daemon held
    the answer 6 s), wheel-scrolled up 3,000 px, then ~1,200 rows were appended: same element,
    `dTop = 0`, `scrollTop` unchanged (a transient 6 px excursion of the sampled row occurred once
    during the burst of appends and settled at 0; the 11 prepends showed none).
  - Pinned at the bottom: with a page request in flight (fetch delayed 2.5 s in the page) clicking
    "Jump to latest" kept `distFromBottom = 0` after the page arrived (`scrollTop` 9578 → 25578).
  - Failure: disconnecting while a request was pending showed "Couldn't load earlier messages." + Retry;
    reconnecting did not loop; Retry loaded the page with `dTop = 0`.
  - Screenshots were taken before/after the first prepend (status pill "Loading earlier messages…",
    then the same rows 4–5 px lower in the capture while the DOM sampler reported 0 px; the screenshot
    was taken while the scroll was still settling, the sampler is the measurement).
- A fork or reconnect replacing the window while a page is in flight: covered by the stale tests
  (window unit tests + `loadOlderPage`), not driven live (a live fork was not exercised).
- Known edge (documented in AGENTS.md): a tool card that exists only as the end of a call started
  above the window, when it is the first visible row, is merged into the older row at the start's
  position on arrival, so its key changes and the view can shift once.

## Build & test results
```
$ npx tsc -p packages/workbench --noEmit
(no output; success)

$ npx oxlint <older-pages.ts, older-pages.test.ts, use-older-pages.ts, Timeline.tsx, Timeline.module.css, stream-script.ts, stream-script.test.ts>
(no warnings in these files)

$ npx oxfmt --check <same files>
All matched files use the correct format.

$ npx vitest run packages/workbench packages/client packages/server/src/agent/providers/mock
Test Files  197 passed (197)
     Tests  2871 passed (2871)
```
