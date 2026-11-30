# Task 004 — Live check of packs and viewer default; documents — Summary

- **Sprint:** sprints/sprint-160-extensions-panel-viewer-default
- **Completed:** 2026-11-30
- **Status:** done

## What was implemented
Documents (subagent): root `AGENTS.md` (`viewer_settings_*` bullet rewritten, new "Extension packs" bullet), `packages/server/AGENTS.md`, `packages/client/AGENTS.md`, `packages/workbench/AGENTS.md`, `packages/cli/README.md`, `docs/MOLVIEWER_DECOUPLING.md` (§ 4.4 and the "degrade to enabled" passages now say the client supplies per-viewer defaults); orchestrator fixed the stale comment in `viewer-settings-store.ts:82`. Specs' status lines and `preinstalled-extensions.md` are closed in 163/t004.

Live run (orchestrator, scratch `PI_STUDIO_HOME`/`PI_STUDIO_PI_HOME` in `/tmp/live160`, daemon `node packages/server/dist/daemon/main.js` on 127.0.0.1:6790, web client through the Vite dev proxy, Tern browser; the owner's daemon and `~/.pi-studio` untouched; `github.com/avatsaev/pi-molagent` was readable with `git ls-remote`):
- CLI: `extensions list` showed `science (off)`; `select science` → `installed 1 of 1 recommended extensions` in 1.9 s and `settings.json` named pi-molagent; `select` (drop) → `removed 1`, `settings.json` no longer named it, list `science (off) … off`; re-select installed again; drop removed again.
- Panel (Settings → Extensions, after Skills): lists Baseline (Always on, three Installed entries) and Science (switch off, entry `Off`), "Sync now", footnote. Switch on: "Installing… This can take several minutes" during the request, then `Installed: github.com/avatsaev/pi-molagent` and the entry `Installed`. A second client (CLI `select`) dropped the pack and the open panel changed to `Off` with no action (the `extension_packs_changed` broadcast). Switch off: the confirm dialog read "Turn off Science? Its packages that Pi Studio installed are removed from this daemon. Agents already running keep them until they restart."; cancelling left it on; accepting removed it (`Removed: git:github.com/avatsaev/pi-molagent`, entry `Off`, `settings.json` clean).
- Viewers: Molecule Viewer off and PDF Viewer on with no stored row ("Off by default." in the description); turning it on wrote `{"molviewer":{"enabled":true}}` to `viewer-settings.json` and survived a reload.

## Build & test results
Wave 5 gate below. Doc gate greps: `molagent` appears only as `molagent.ai` hosts, `pi-molagent` and one quoted error message in a feedback log.

## Acceptance criteria
- [x] The live steps pass and are recorded above (screenshots taken in the run; not stored in the repo)
- [x] No document says "no removals on deselect", "absent row = enabled" for the molecule viewer, or names a `molagent` pack (the only remaining "absent row" statements are about `pdfviewer`, correct, and a historical audit line)

## Follow-ups / TODO(verify)
Not exercised live: relay delivery of the broadcast, the bootstrap-sync broadcast to a late client, a request longer than 30 s (an install takes ~2 s on this machine). A failed remove keeps its old `lastError` after a re-select (159/t004 note).

## Wave gate
Wave 5 gate (orchestrator, combined tree, 2026-11-30): `npm run build` exit 0; `npm run typecheck` exit 0; `npm run lint` exit 0; `npm test` 356 files / 5320 tests passed; desktop app frontend `npm run check` + `npm test` (29 files / 401 tests) green; `cd desktop && cargo fmt --all && cargo xtask ci` all 8 steps ok after the orchestrator updated `commands/tests.rs:211` (and the docs/comment naming 0.0.127) that the 163/t001 agent missed; `node --test` of the root and app release scripts: 19 and 60 passed.
