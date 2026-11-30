# Task 002 — Live check of the onboarding on Linux

- **Sprint:** sprints/sprint-163-onboarding-close
- **Status:** blocked
- **Type:** test
- **Area:** desktop app + workbench + daemon
- **Priority:** P1
- **Estimated size:** M
- **Depends on:** task-001, sprint-162/task-002, sprint-162/task-004, sprint-162/task-005, sprint-160/task-004

## Goal
Every live criterion of `desktop-onboarding.md` is run once on Linux in the real window, driven by WebDriver
where it can be, and its evidence recorded.

## Context / why
`desktop-onboarding.md` § Acceptance criteria (Live). The owner does not run manual checks; scratch folders
and daemons only, never the owner's daemon or `PI_STUDIO_HOME`.

## Scope references
- `swe/features/desktop-onboarding.md` § Acceptance criteria (Live), § Error handling
- `desktop/apps/pistudiodesktop/scripts/platform-checks/` (`page-ui.mjs`, `webdriver.mjs`, `app-process.mjs`, `stand-in-daemon.mjs`, `update-check.mjs`)
- `data-onboarding-step` attributes (sprint-162/task-003)

## What to build
A scripted run where possible (a new `onboarding-check.mjs` beside the platform checks, with unit tests for
its pure parts), plus recorded manual steps where WebDriver cannot reach (native host-key dialog), covering:
- New folder: no download and no connection before the choice; five screens; "Skip intro".
- Each of the four choices to a connection; each kind's failure, "Choose another", no leftover entry.
- "Scientist" against a scratch `npm start` daemon that can reach pi-molagent; "Coding" sends nothing.
- Provider step shown and skipped; skipped with a credential.
- Quit before connecting (next launch: first screen, no attempt entry); quit after (no onboarding).
- An existing folder made by the previous release: welcome and persona only, connected; with its daemon stopped and auto-start off: workbench and Daemons dialog, no onboarding next launch.
- Help → "Show the Welcome Tour" over a connected workbench.
- `update-check.mjs` against a local manifest still passes; `ui.inspect.onboarding` reads `done` in that run.

## Acceptance criteria
- [ ] Every item above passes, with screenshots or `ui.inspect` output in the summary.
- [ ] Spec criteria ticked with the evidence's date.

## Test / verification plan
- `cd desktop/apps/pistudiodesktop && npm test` (the new script's tests)
- The run itself, as recorded.

## Notes
Owner gates, not blockers for the run: C1 (outdated direct and relay daemons get a toast, not a refusal)
and pi-molagent's repository being public (D9). If the repository is still private, run "Scientist" on a
host whose git can read it and note it.

## Result so far (2026-11-30, orchestrator, Linux, real webview)
Run with a debug build of the app under `pi-desktop-xvfb` (Xvfb, a session D-Bus, `WebKitWebDriver`; driven from Node with `scripts/platform-checks/webdriver.mjs`, `--control` where `ui.inspect` was needed). Scratch everything: `HOME`, `PI_STUDIO_HOME` and `PI_STUDIO_PI_HOME` under `/tmp/onb`; a real single binary built as version 0.0.137 (`npm run build:binary -- --version 0.0.137`), served by a local HTTP server and named in a `--daemon-pin` file (the compiled-in pin is 0.0.131, below the new minimum 0.0.137, so every published binary is `outdated` until a 0.0.137 daemon is released); a scratch `npm start`-style daemon on 6791; a scratch relay on 7050 with a relay-connected daemon on 6792. Scripts and screenshots kept in `/tmp/onb-shots/` (not in the repo; the driver is ad hoc and no `onboarding-check.mjs` was written). Nothing of the owner's was touched.

Observed:
- **New folder, plain launch (no flags):** `boot.onboarding` `{stage:"new", forced:false, localDownloadBytes:58701474}`, first step `welcome-1`; while on the welcome and persona screens the local daemon state stayed `checking` (nothing downloaded, nothing started); five welcome screens; "Skip intro"; no `<video>` element.
- **"This machine"** (Scientist): the app downloaded and installed 0.0.137 from the pin, started it on 6767, reached the provider step in 2 s; `config.json` packs `["science"]`, `viewer-settings.json` `molviewer` on, `settings.json` `onboarding.stage: "done"`. A "This machine" with the pinned version's archive a 404: "The download failed" with Retry and "Choose another"; `settings.json` stays `{stage:"new"}`; after "Choose another" the four cards are back and Address then connected.
- **Address, "Coding":** connected, provider step shown and "Skip" worked, summary (daemon name, kind, version 0.0.137, "None connected. Add one in Settings → Model Providers"), "Start using Pi Studio" → workbench. The daemon received no viewer or pack request (no `viewer-settings.json`, no `config.json`). Next launch: `stage: "done"`, workbench, no onboarding.
- **Pairing link, "Scientist", through a local relay:** connected, `science` "Installed" on the summary (so `extension_packs_changed`/the answer travelled over the relay), viewer on, entries `["local","relay"]`.
- **Failures (Address):** refused port: "Cannot connect to 127.0.0.1:6999: connection refused. Is the daemon running, and is the address right?" with Retry, "Choose another", and a disabled "Continue" still drawn in the action row; during the failure `daemons.json` held the entry and `onboarding.attempt` was set; "Choose another" removed the entry and cleared `attempt`. An unroutable address (10.255.255.1) answered "host unreachable" at once on this network, so the 15 s limit was not seen.
- **Quit mid-attempt:** entry and `attempt` stayed on disk after the quit; the next launch showed `welcome-1`, `stage: "new"`, entry removed, `attempt` cleared.
- **Existing folder** (the previous release's shape: a direct entry, no `onboarding` key): `stage: "existing"`, welcome and persona shown, no daemon step, "Scientist" applied (viewer on, `science` installed, summary "Science tools Installed"). Note: the connection opens while the welcome screens are still up, and the connect marks the stage `done` (`boot.onboarding.stage` read `done` while `welcome-1` was on screen), so quitting on the welcome screens skips the rest at the next launch. This is the intended "finish at connection" rule (162/t005) applied to the existing path.
- **D26 (existing folder, its daemon stopped):** after the persona screen the app handed over to the workbench showing "connection refused" with Retry; `settings.json` `done`; no onboarding next launch; after starting the daemon and pressing the workbench's Retry the persona was applied (viewer on, `science` in `config.json`), the pack toast with "Open Settings" appeared and the button opened Settings on **Extensions** (Baseline always on, Science on, all Installed).
- **Layout:** at a 480×320 window (the driver accepted the rect; `innerHeight` 295) every step had no horizontal overflow and no button outside the viewport (welcome 1–5, persona, daemon).
- **Keyboard:** Enter on `welcome-1` advanced (synthetic `keydown`; initial focus is on the heading); Escape did nothing.

## Blocker
Not checked on this machine, so the task's "every item passes" is not met:
1. **SSH choice and its failures:** the image has no `sshd` and the host's was not used (it would touch the owner's `~/.ssh`). Needs an image with OpenSSH (desktop/docs/development.md describes the three-sshd setup used for the SSH checks).
2. **Help → "Show the Welcome Tour" over a connected workbench:** a native menu cannot be clicked from WebDriver, there is no `xdotool`, and the page may not emit the event (`event.emit not allowed`). The page-side listener is unit-tested (`host/onboarding.test.ts`) and the menu model by the engine tests, nothing end to end. Needs a person on a desktop (or a runner with an input tool).
3. **Provider step skipped when a credential exists**, and a real login in the provider step: not run (needs an API key; scratch `auth.json` would do).
4. **`update-check.mjs` against a local manifest** with `ui.inspect.onboarding` `done`: not run (needs installers and the release workflow's setup).
5. **Existing folder with auto-start off and a stopped local daemon:** only the direct-entry variant (D26 above) was run.
6. The 15 s connection limit, an install longer than 30 s, a `select` after "Choose another" refused `busy` (not seen: Address worked right after the failed "This machine"), and `local.start()` on an already-running daemon (seen: a second app launch adopted the daemon already on 6767 without error).

To unblock: run items 1–5 on a machine with an input tool and sshd (or by hand), then move this task to `done/`.
