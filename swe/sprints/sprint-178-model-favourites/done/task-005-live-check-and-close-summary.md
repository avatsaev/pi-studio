# Task 005 — Live check, docs, spec close — Summary

- **Sprint:** sprints/sprint-178-model-favourites
- **Completed:** 2026-12-08 22:01
- **Status:** done

## What was implemented
Live check in headless Chromium against a throwaway daemon whose mock catalogue was patched (build output only, restored afterwards) to offer four models from three providers (the stock mock offers one, without a provider): starring Mock Deep, Fast and Large put a `Favourites` section first and kept the menu open; Alt+] cycled Deep > Fast > Large > Deep, Alt+[ went back and wrapped, nothing was typed into the composer, the note `Model: Mock Deep` showed under the card; Settings → Models listed the favourites, Down reordered, Add listed the non-favourite model, an unavailable stored favourite was dimmed with `Not available on this daemon` and × removed it. Docs: workbench AGENTS.md (Model favourites invariant). Spec updated. Screenshots are in `/tmp/composer-screens/` (not committed).

## Files created / changed
| File | Change |
|------|--------|
| `packages/workbench/AGENTS.md` | docs |
| `swe/features/model-favourites.md` | status + acceptance |

## How it satisfies the scope
See the task's acceptance criteria; testable parts are proven by the live run above and the unit tests of tasks 001-004; criteria that need a browser are checked in the sprint's live-check task.

## Build & test results
```
$ npm run build                          -> success
$ npm run typecheck                      -> success
$ npm run lint                           -> 0 errors (warnings in other packages, pre-existing)
$ npm run fmt:check                      -> clean
$ npm test                               -> 428 files, 6481 tests passed
Live: throwaway dev daemon (127.0.0.1:6791, temp home) + web-client dev server on 5173 (the dev daemon only allows that origin); headless Chromium 1280x820. The owner's daemon on 6767 was never touched.
```

## Follow-ups / TODO(verify)
Not run: Firefox, the desktop webview, macOS Option, drag and drop, Alt+↑/↓ on a row, the `F` key in the menu. Finding: a catalogue row without `provider` (the stock mock) cannot be cycled to; a real Pi always sets it.
