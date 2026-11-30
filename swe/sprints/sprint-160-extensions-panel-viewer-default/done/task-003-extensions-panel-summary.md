# Task 003 — Settings → Extensions panel — Summary

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Category `Extensions` after Skills (lazy, `available: caps.extensionPacks`); `rpcKeys.extensionPacks()`; hooks `useExtensionPacksQuery` (list, invalidated by `onExtensionPacksChanged`, re-listed after reconnect) and `useExtensionPackOperations` (one request at a time, SDK limit, set/sync answers replace the cache; exported pure helpers `nextSelection`, `turnOffConfirmText`, `asListResponse`, `syncRunningElsewhere`, `controlsDisabled`, `switchChecked`, `operationLabel`, `describeOutcome`); `ExtensionsPanel` with header note and last sync, a section per pack (`core` "Always on", others a switch, off asks first), entry rows with expandable `lastError`, "Installing…"/"Removing…" with "This can take several minutes", inline dismissible report lines, "Sync now", the footnote.

## Files created / changed
| File | Change |
|---|---|
| `packages/workbench/src/features/extensions/ExtensionsPanel.tsx`, `.module.css`, `use-extension-packs.ts`, `use-extension-packs.test.ts` | new (18 tests of pure helpers) |
| `packages/workbench/src/features/settings/settings-categories.ts`, `.test.ts` | cap, category, test |
| `packages/workbench/src/lib/connection/rpc-keys.ts` | `extensionPacks()` |
| `packages/workbench/AGENTS.md` | layout and settings note |

## How it satisfies the scope
The hooks use `useOpenClient()` (reconnect re-subscribes and re-lists). A set answer with `ok: false` also replaces the cache.

## Build & test results
`npx vitest run packages/workbench/src/features/settings packages/workbench/src/features/extensions`: 76 passed; `design-tokens.test.ts` 2 passed; `npx tsc -b packages/workbench` ok; oxlint, oxfmt clean.

## Acceptance criteria
- [x] Category present with `extensionPacks`, absent without
- [ ] (live) panel against `npm start` in a browser, second window on the broadcast: carried into 160/t004
- [ ] (live) a request over 30 s neither times out nor re-enables early: by construction (SDK limit 15 min, controls disabled until settled); carried into 160/t004

## Follow-ups / TODO(verify)
Component rendering is untested by project policy and unchecked in a browser until 160/t004. The dev daemon has no pack RPCs: use `npm start`.

## Wave gate
Wave 3 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 355 files / 5290 tests passed; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok.
