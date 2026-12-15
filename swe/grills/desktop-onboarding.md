# Grill — Desktop onboarding

> Status: grilled; built 2026-11-30 (sprints 159–163, see the three specs)
> Confirmed: the engineer confirmed the readout on 2026-11-30: D1–D27 and P1–P18 as written.
> Specs: [../features/desktop-onboarding.md](../features/desktop-onboarding.md),
> [../features/extension-packs-settings.md](../features/extension-packs-settings.md),
> [../features/molecule-viewer-default.md](../features/molecule-viewer-default.md) (written 2026-11-30).
> Round 7 (2026-12-15): D35–D38, the owner's decisions on the PM's change request; **D28–D30 are superseded by
> D35**, D31 and D32 stay (spec: `features/desktop-onboarding.md` § Addition 2026-12-15, `features/skill-categories.md`).
> Started: 2026-11-30   Last updated: 2026-12-15   Rounds: 7
> Engineer: avatsaev   Agent: Claude (omp)

## Raw idea

> I would like to design an onboarding that displays when user first launches the dekstop app, rough path;
>
> Welcome screes: Welcome screens, quickly explains main features of pi-stduio (from top to bottom: Headline ->  (screenshop/video) ->  Quick feature desription  a few sentesnces) (max 5 screens)
> Personal screen: Determines which persona will use the Pi-Stduio, default persona (basic agentic coding use), or scientist, pi-molagent user.
> -> Daemon location selection: (Local (auto installed), SSH (auto installed), already installed daemon on a network adreess, Relay mode)
> -> If scientists persona, molviewer is atomatically enabled, science extension pack is atuomatically installed along with pi-molagent (which is already included in science extension pack)
> -> welcome screenshots and videos can be placeholders for now, i will make them once the onboarding is ready and functions
> -> any other suggestions for smooth onboarding welcome

## Codebase context

| Area | Path(s) | Fact that matters |
|------|---------|-------------------|
| First launch today | `desktop/crates/model/src/registry.rs` (`RegistryV3::default`), `desktop/crates/shell/src/supervisor.rs` (`resolve_current`, `ensure_binary`), `packages/workbench/src/hooks/use-connection.ts`, `packages/workbench/src/features/daemons/connect-current.ts` | There is no first-run code and no flag. The registry always holds the entry "This machine", and it is the current one. With `autoStartLocalDaemon` on (the default) the first launch downloads the pinned daemon (57 to 68 MB), installs and starts it, and connects, without asking |
| What the page renders | `desktop/apps/pistudiodesktop/src/main.tsx`, `packages/workbench/src/shell/WorkspaceShell.tsx`, `packages/workbench/src/shell/WorkbenchBoot.tsx` | The page always renders `<Workbench host>`. There is no router. The Daemons screen is a dialog inside the workbench, opened by `useDaemonsStore.open` |
| Daemon entries | `packages/workbench/src/host/types.ts` (`HostDaemons`, `NewDaemon`), `packages/workbench/src/features/daemons/` (`DaemonForm.tsx`, `daemon-form.ts`, `daemons-screen-actions.ts`) | Kinds: `local` (always there, not removable), `direct` (name, address, optional password), `relay` (name, pairing link), `ssh` (name, host, optional user, port, key file, jump host, daemon port, passwords; hosts suggested from `~/.ssh/config`). `add` does not switch; `switchTo(id)` reloads the page |
| Progress and failures | `packages/workbench/src/host/types.ts` (`LocalDaemonState`, `RemoteDaemonState`), `packages/workbench/src/features/daemons/daemon-presentation.ts` | Local: `downloading{received,total}`, `installing`, `starting`, `running`, `failed{reason}` (`download_failed`, `checksum_mismatch`, `install_failed`, `not_healthy`, …), `unsupported` on Windows. SSH: `not_installed`, `installing{stage: downloading/sending/unpacking/starting}`, `unsupported{system}`, `failed{reason}`. Actions answer at acceptance; the outcome arrives as a state change |
| Waits | `desktop/crates/shell/src/cli_answers.rs`, `desktop/crates/shell/src/remote_supervisor.rs`, `desktop/apps/pistudiodesktop/src-tauri/src/daemon_install.rs` | Local start up to 90 s after the download; the download has a 60 s stall limit and no total limit. SSH: check 60 s, unpack 120 s, start 90 s. Relay connect 15 s |
| App settings | `desktop/crates/model/src/lib.rs` (`Settings`, `Settings::set`), `desktop/crates/engine/src/settings_cmds.rs` | `settings.json` holds `autoStartLocalDaemon`, `checkForUpdates`, `shareUsageData`, `usageId` and the one global workbench key (`pi-studio-appearance`). `settings.set` accepts three named booleans only. Every other workbench key is stored per daemon entry (`daemon-state/<id>.json`), so a per-entry key cannot hold "onboarding done" |
| Host contract | `packages/workbench/src/host/types.ts` (`WorkbenchHost`) | Desktop-only features are optional host members (`daemons?`, `updates?`, `zoom?`, `usageData?`); the browser host has none of them |
| Extension packs | `packages/server/src/extensions/curated-packs.ts`, `packages/server/src/extensions/extensions-rpc.ts`, `packages/client/src/pistudio-client.ts` (`listExtensionPacks`, `setExtensionPacks`) | Two packs exist: `core` (always on) and `molagent` (one package, `git:github.com/avatsaev/pi-molagent`, marked in the code as a private repository). **There is no `science` pack.** The selection is per daemon (`config.json`). `extension_packs_set_request` answers only when the whole install has finished (180 s per package, SDK limit 15 min), sends no progress, needs the network on the daemon's host, and reports failures per package (`unauthorized`, `network`, …). Deselecting a pack uninstalls nothing. The workbench has no screen for packs; only the CLI uses these RPCs |
| Viewer settings | `packages/server/src/viewers/`, `packages/workbench/src/viewer-plugins/viewer-settings-store.ts`, `packages/workbench/src/features/settings/ViewersPanel.tsx` | Per daemon. **The molecule viewer is on by default**: an absent row means enabled, and there is no way to make one viewer default to off other than writing `enabled: false` |
| Model provider | `packages/workbench/src/features/chat/onboarding-nudge.ts`, `packages/workbench/src/features/chat/Timeline.tsx`, `packages/workbench/src/features/provider-auth/` | A new daemon has no model credential and cannot run a turn. The only hint is in an empty chat tab ("Connect a model provider"); nothing is shown before a chat tab is open |
| First workspace | `packages/workbench/src/features/workspace/TabPanelHost.tsx`, `packages/workbench/src/features/workspace-picker/OpenWorkspaceDialog.tsx` | After connecting to a new daemon the main area says "No workspace open" with an "Open Workspace" button that opens a folder browser on the daemon's host |
| Scripted runs | `desktop/apps/pistudiodesktop/src-tauri/src/main.rs` (`--config-dir`, `--control`), `.github/workflows/desktop-release.yml` (`update-check`), `desktop/apps/pistudiodesktop/scripts/snapshot.mjs` | Every release starts the published build with a new configuration folder on three systems; a screen that waits for a person would stop those runs |
| Media and CSP | `desktop/apps/pistudiodesktop/src-tauri/tauri.conf.json`, `desktop/apps/pistudiodesktop/vite.config.ts`, `desktop/ATTRIBUTION.md` | `img-src 'self' data: blob:`, `media-src 'self' blob:`: only media bundled in the app can be shown. Bundled files are embedded in the binary. No image or video is bundled today |
| Usage data | `swe/features/desktop-usage-data.md` (D10) | Decided on 2026-11-25: no message about usage data at first launch |
| Older specs | `swe/features/app-navigation-screens.md`, `swe/features/desktop-app.md`, `swe/grills/desktop-relay-ssh.md:211-216` | They describe a `/welcome` route and `desktopDaemonMode` that were never built. The relay/SSH grill recorded "a first-run screen with three choices" as an idea not taken up then, and that first-use experience is a high priority for the owner |

## Problem & outcome
- **Who:** a person who starts the desktop app for the first time.
- **Today:** the app shows the empty workbench and, without asking, downloads and starts a daemon on this machine. Nothing explains the product, the other places a daemon can run, the missing model credential, or the scientific tools.
- **Done means:** after the last onboarding screen the app is connected to a daemon the person chose, and the person has been offered the step that gives that daemon a model credential (D5).
- **Measured by:** a first launch from an empty configuration folder reaches a connected daemon through the onboarding's own screens, with no use of the Daemons dialog or the Settings dialog.

## Goals
- Explain the product in at most five welcome screens before anything is installed (D2).
- Let the person choose where the daemon runs, instead of installing one on this machine without asking (D3, D6).
- Set up a daemon for scientific work from one choice, the persona (D7, D8).
- Offer the model-provider login inside the onboarding (D5).
- Let the person change the packs of a daemon later, in the window (D14).

## Non-goals
- No onboarding in the browser client (D1).
- No "open a folder" step: the onboarding ends before the first workspace is opened (D5).
- No third persona (D7).
- The persona is not a stored setting and is not applied to daemons added later (D12, D14).
- Nothing is ever deselected, uninstalled or switched off on a daemon by the onboarding (D11).
- No theme choice in the onboarding (D19).

## Happy path
A new install, "Scientist", a daemon on this machine:

1. The person starts the app for the first time. The onboarding fills the window. Nothing is downloaded and nothing connects (D17, P3).
2. Five welcome screens, each a headline, an image and a few sentences, with Continue, Back and "Skip intro" (D2, D6, D23).
3. The persona screen: "Coding" is preselected; the person picks "Scientist" and continues (D7).
4. The daemon screen: four choices. The person picks "This machine". The screen shows the download, the install and the start, then the connection (D3, P3).
5. The moment the daemon is connected, the onboarding is recorded as done (D16), and the persona is applied in the background: the `science` pack is added to the daemon's selection and the molecule viewer is turned on (D11, D13).
6. The provider screen: the provider list of Settings → Model Providers. The person logs in to one, or skips (D5, P5).
7. The summary screen: the daemon, the provider state, the pack's state (installing, installed, or failed with Retry). Its button closes the onboarding (P6).
8. The workbench appears, connected, with "No workspace open".

Variants:
- **"Coding":** step 5 applies nothing; the summary shows no pack.
- **SSH:** the Daemons dialog's SSH form; a host without a daemon gets it installed, an old one is updated, with the existing stages shown (P4, P10).
- **Address or pairing link:** the Daemons dialog's form; the app connects (P10).
- **An install that already has a working daemon:** welcome screens, persona, then the app connects to the daemon in use as it does today; the provider screen only if that daemon has no credential; then the summary (D15, D20).
- **Later:** Help → "Show the welcome tour" replays step 2 over the workbench (D18, P17). Settings → Extensions shows the daemon's packs, each with a switch and its state (D14, D22).

## Decisions
| # | Theme | Question | Decision | Rationale | Round |
|---|-------|----------|----------|-----------|-------|
| D1 | scope | Which client shows the onboarding, and when? | The desktop app, at its first launch | Raw idea | 0 |
| D2 | happy path | Order of the steps | Welcome screens (at most 5; each: headline, then a screenshot or video, then a few sentences), then the persona, then where the daemon runs | Raw idea | 0 |
| D3 | happy path | Choices for where the daemon runs | This machine (installed by the app), an SSH host (installed by the app), a daemon already running at a network address, a relay pairing link | Raw idea; these are the four existing entry kinds | 0 |
| D4 | scope | Welcome media | Placeholders for now; the engineer makes the real screenshots and videos once the onboarding works | Raw idea | 0 |
| D5 | outcome | Where does the onboarding end? | After a "Connect a model provider" step that can be skipped. Opening the first folder is not part of it | Engineer, as recommended: without a credential the first prompt fails, and today's hint only shows inside an empty chat tab | 1 |
| D6 | scope | What can be skipped? | The welcome screens only ("Skip intro"). The persona screen has a preselected default. The daemon choice is required | Engineer, as recommended: the daemon choice is where the person agrees to a download of about 60 MB | 1 |
| D7 | scope | How many personas? | Two: "Coding" (the default) and "Scientist" (the pi-molagent user) | Engineer, as recommended | 1 |
| D8 | integration | The `science` pack does not exist | The `molagent` pack is renamed `science`. It still holds one package, pi-molagent; more can be added later | Engineer, as recommended: matches the raw idea, one pack per persona | 1 |
| D9 | dependency | pi-molagent's repository is private today | It will be public before the onboarding ships. A failed install is handled like any other install failure; there is no special case for "private" | Engineer | 1 |
| D10 | data | The molecule viewer is on for everyone today; the raw idea has the scientist persona enable it | The product default changes: the molecule viewer is off unless it was turned on. "Coding" is the default mode and writes nothing; "Scientist" turns the viewer on | Engineer, in his own words: "Molviewer It should be off by default in the settings, Coding persona is just the default mode". The agent had recommended leaving it on for everyone | 2 |
| D11 | integration | "Scientist" on a daemon that is already set up (any of the four kinds) | Applied without asking, additions only: `science` is added to whatever is selected, the molecule viewer is turned on; nothing is deselected or switched off | Engineer, as recommended: nothing is lost, one rule for all daemon kinds | 2 |
| D12 | scope | Daemons added after the onboarding | The persona is applied once, to the daemon chosen in the onboarding. A daemon added later gets nothing automatically | Engineer, as recommended: no surprise installs on a host just because the app connected to it | 2 |
| D13 | timing | The wait while the science pack installs | It runs in the background; the onboarding moves on to the model-provider step and the last screen shows the result (installed, or failed with Retry) | Engineer, as recommended | 2 |
| D14 | scope | Changing one's mind later | The persona is a one-time shortcut and is not stored. The feature adds a Settings → Extensions panel: the packs of the connected daemon, each with a switch and its install state | Engineer, as recommended: otherwise the CLI is the only way, and a failed install would be invisible after the onboarding | 2 |
| D15 | state | Who sees the onboarding? | Everyone once: an install that exists before the feature (and already has daemons) also sees it at its first launch after the update | Engineer, against the agent's recommendation to show it to new configuration folders only | 3 |
| D16 | state | The app is quit in the middle | "Done" is recorded at the moment the chosen daemon is connected. A quit before that starts again from the first screen at the next launch; a quit after that shows no onboarding again | Engineer, as recommended; the model-provider hint in the chat remains for a person who quit before that step | 3 |
| D17 | happy path | Shape on screen | The whole window. The workbench is not shown, and nothing connects, until a daemon is chosen | Engineer, as recommended: today the workbench connects to "This machine" by itself as soon as it appears | 3 |
| D18 | scope | Seeing the welcome screens again | A "Show the welcome tour" item in the Help menu replays the welcome screens only, never the persona or daemon steps | Engineer, as recommended; it is also how the real screenshots and videos are checked later | 3 |
| D19 | scope | A theme choice in the onboarding | None; the theme stays in Settings → Appearance | Engineer, as recommended | 3 |
| D20 | happy path | An install that already has a working daemon reaches the daemon step (D15) | The step is skipped: welcome screens, persona (applied to the daemon in use), then the provider step only if that daemon has no credential | Engineer, as recommended: nobody with a working daemon should choose again; the Daemons dialog is still there | 4 |
| D21 | failure | The chosen daemon fails (download, SSH host unreachable, wrong link, address refuses, wrong password) | The step stays, shows the reason and offers Retry and "Choose another". The entry added for the failed attempt is removed when the person chooses another; "This machine" always stays | Engineer, as recommended: no dead entries in the Daemons list after the onboarding | 4 |
| D22 | integration | Settings → Extensions: a pack is switched off | Off deselects the pack and uninstalls its packages from the daemon's Pi | Engineer, as recommended: a switch that says "off" while the tools keep loading misleads. This is new daemon work (today deselecting uninstalls nothing) and settles the open decision in `swe/features/preinstalled-extensions.md` | 4 |
| D23 | content | Topics of the welcome screens | Five, with placeholder text and media: (1) what Pi Studio is: the Pi coding agent, run by a daemon on a machine the person chooses; (2) many sessions side by side: workspaces, split panes, tabs, agents that keep running when the window is closed; (3) everything around the agent in one window: files and viewers, diffs and git, terminals; (4) the person's models: providers, thinking levels, skills and extensions; (5) anywhere: this machine, a server over SSH, or a pairing link | Engineer, the agent's draft; the final texts are the engineer's (D4) | 4 |
| D24 | content | Formats of the welcome media | Still images and animated images (WebP) only. No video files | Engineer, as recommended: the Linux webview plays video only with the system's codecs installed; an animated image looks the same on the three systems | 5 |
| D25 | privacy | Usage data about the onboarding | Nothing new is sent | Engineer, as recommended: consistent with the usage-data decision of 2026-11-25 and with D14 | 5 |
| D26 | failure | An install with a daemon (D20) whose daemon cannot be reached after the persona screen | The onboarding ends there, into the workbench, which opens the Daemons dialog as it does today. "Done" is recorded at that point. A "Scientist" choice is applied if that daemon connects during this run, otherwise it is dropped | Engineer, as recommended. This is the one case where "done" is recorded without a connection (D16) | 5 |
| D27 | timing | Going back during a wait (download, SSH install) | "Choose another" appears only after a failure or a time limit, not during the wait | Engineer, against the agent's recommendation to allow it during the wait. Consequence: the download has no total time limit (only "no data for 60 s"), so a slow download that keeps moving holds the person on the progress bar; quitting the app is the way out, and the next launch starts the onboarding again (D16) | 5 |
| D28 | scope (round 6) | pi-molagent 2.0 has `/molagent:onboarding` (the kinds of work, written to `molagent.json` as `profile`, which decides which skills load). Fold it into the onboarding? | Yes: when the persona is "Scientist" and the `science` pack is installed, the onboarding runs molagent's own command in a step of its own and shows its questions there (option A: a temporary agent, molagent's dialogs rendered by the workbench). pi-studio knows only the command's name | Engineer. Rejected: copying molagent's catalog and file writing into pi-studio (B), and running it in a chat after the onboarding (C) | 6 |
| D29 | data | The temporary agent afterwards | Deleted | Engineer, as recommended | 6 |
| D30 | content | molagent's sharing question ("Share these answers with the MolAgent team…") | Shown as molagent words it | Engineer, as recommended | 6 |
| D31 | scope | `/molagent:init` (probes the machine, reads job scripts, may submit a test SLURM job) | Not in the onboarding: it runs in a chat. The summary names it | Engineer, as recommended | 6 |
| D32 | timing | The science step while the pack is still installing | It waits with "Installing science tools…"; no Skip | Engineer, against the agent's proposal of a Skip during the wait | 6 |
| D33 | delivery | Where the change lands | On the open onboarding pull request (#75) | Engineer, as recommended | 6 |
| D34 | branding | The app's name after "Scientist" | The toolbar and the window title read "MolAgent" instead of "Pi Studio". Stored by the app when the onboarding ends with "Scientist", kept across launches and daemons; "Coding" stores "Pi Studio". No setting changes it later: only another onboarding run does. A narrow exception to D14: the name is stored, not the persona | Engineer: stored (not derived from the daemon's packs), no Appearance switch, window title included | 6 |
| D35 | scope (round 7) | The PM's change request: replace the chat-style science step | A native "Your research interests" step of checkboxes, one per skill category from the installed package's catalog, writing Pi skill filters through the daemon. pi-molagent's `/molagent:onboarding`, its profile and the temporary agent go. Supersedes D28–D30 | Owner, 2026-12-15, after review | 7 |
| D36 | content | The PM's "Choose your workspace" wording | Kept, although "workspace" also names project workspaces in the app | Owner, against the agent's suggestion | 7 |
| D37 | content | Empty categories (no skills yet) on the step | Shown, without counts | Owner, 2026-12-15 | 7 |
| D38 | architecture | Coupling between Pi Studio and pi-molagent | As loose as possible: a generic skill-category contract declared in the package's `package.json`; no pi-molagent name, source or command in Pi Studio's logic | Owner, 2026-12-15 | 7 |

### Proposed by the agent (confirmed at the readout)

| # | Point | Proposal | Why |
|---|-------|----------|-----|
| P1 | Where "off unless turned on" lives (D10) | In the workbench: a default per viewer (molecule viewer off, PDF viewer on), used when the daemon has no row for it. The daemon keeps knowing nothing about viewers and stores a row only when someone changes a switch | The daemon's viewer settings are an open record by design (`docs/MOLVIEWER_DECOUPLING.md` § 4.4). Shown to the engineer in round 3; no objection |
| P2 | Daemons that exist before this change (D10) | No migration. On every daemon where nobody ever changed the switch, the molecule viewer is off after the update until it is turned on in Settings → Viewers. A damaged settings file, or a daemon without viewer settings, also means off | The project's rule: no migrations; a default is a default in every direction. Shown in round 3; no objection |
| P3 | When the daemon for this machine is downloaded | Only after the person chose "This machine", never during the welcome screens | D6: the daemon choice is where the person agrees to the download. Shown in round 3; no objection |
| P4 | SSH host without a daemon, or with an old one | Choosing "SSH" is the agreement to install: the daemon is installed, or updated, with no second button. Host-key and password prompts are the existing ones | Raw idea: "SSH (auto installed)". Shown in round 4; no objection |
| P5 | The provider step | Skipped by itself when the daemon already has a credential. It shows the same provider list and login flows as Settings → Model Providers | D5, D20. Shown in round 4; no objection |
| P6 | The summary screen | Shows the daemon, the provider state and, for "Scientist", the pack's state. Its one button closes the onboarding into the workbench. A pack that is still installing or fails after that: a toast, and Settings → Extensions shows it with Retry | D13, D14. Shown in round 4; no objection |
| P7 | "Scientist" when the pack install fails | The molecule viewer is turned on anyway; the two steps are independent | Shown in round 4; no objection |
| P8 | Windows | "This machine" is shown disabled with the reason (there is no daemon for Windows); the three other choices work | `LocalDaemonState` is `unsupported` there. Shown in round 4; no objection |
| P9 | Scripted runs (`--control`, `--config-dir`) | They never show the onboarding and behave as today. A flag `--onboarding` forces it, which is also how it is seen on a new folder. Automation gets commands to read and drive the steps | Every release starts the published build with a new folder on three systems. Shown in round 4; no objection |
| P10 | The address, pairing-link and SSH forms | The ones of the Daemons dialog (same fields, same checks), with the name prefilled | One form, two places. Shown in round 4; no objection |
| P11 | Old daemons | The app's minimum daemon version rises to the daemon release that has the `science` pack and the uninstall. An older daemon at an address or behind a link is refused as too old, as today | A daemon that still calls the pack `molagent` would answer "unknown pack". Shown in round 5; no objection |
| P12 | Order of release | The daemon changes first (pack rename, uninstall, Settings → Extensions, the viewer default), then the desktop release with the onboarding. No feature flag | The desktop app pins a daemon version. Shown in round 5; no objection |
| P13 | A daemon whose automatic extension install is turned off (`PI_STUDIO_EXTENSIONS_AUTOSYNC=false`) | "Scientist" still selects the pack; the summary and the panel say it was not installed and why | Today a selection change does nothing there. Shown in round 5; no objection |
| P14 | Details of switching a pack off (D22) | Only packages the pack installed are removed; one the person installed or changed by hand is left and named. `core` is listed without a switch. Agents already running keep their tools until their next start, and the panel says so (also for a pack just installed) | The daemon already tells its own installs from the person's (`user_modified`, `user_removed`). Shown in round 5; no objection |
| P15 | The app is quit while the pack installs | The daemon finishes the install; the result is in Settings → Extensions | The selection is saved before the install starts. Shown in round 5; no objection |
| P16 | Keyboard and layout | Enter continues; Back is a button and Alt+Left; the welcome screens have dots and can be stepped with the arrow keys; the layout works at the window's minimum size; "reduce motion" stops the animated images | Shown in round 5; no objection |
| P17 | The Help-menu replay (D18) | Opens over the workbench and does not touch the connection | Shown in round 5; no objection |
| P18 | Older specs | `swe/features/app-navigation-screens.md` and `swe/features/desktop-app.md` describe a `/welcome` route and `desktopDaemonMode` that were never built; they are marked as replaced by this feature's spec | Shown in round 5; no objection |

## Data & state
- **Persona:** chosen once in the onboarding, held only until it has been applied to the chosen daemon; not stored afterwards (D12, D14).
- **Pack selection:** the daemon's existing selection (`daemon.extensions.packs` in its `config.json`); "Scientist" adds `science` to it (D8, D11).
- **Molecule viewer:** the daemon's existing viewer settings; "Scientist" writes "on". With no row it is off (D10, P1).
- **"Onboarding done" mark:** one mark per configuration folder (an app setting, not a per-daemon key), absent on every install at the first launch of a build with the feature (D15). Written when the chosen daemon is connected (D16), or, on an install whose daemon cannot be reached, when the onboarding ends into the workbench (D26). No step position is stored.
- **A daemon entry added by the onboarding:** an ordinary entry of the Daemons list. One added for an attempt that failed is removed when the person chooses another (D21).
- **Welcome media:** files bundled in the app (D4, D24).
- **Nothing else is stored,** and nothing is sent anywhere (D25).

## Integration points
| Existing module / service / config | How the feature touches it | Direction | Risk / note |
|------------------------------------|----------------------------|-----------|-------------|
| First launch: `desktop/crates/shell/src/supervisor.rs` (`resolve_current`), `packages/workbench/src/hooks/use-connection.ts` | The automatic start of the daemon on this machine, and the automatic connection, wait for the onboarding | changes | Today both happen as soon as the window appears (D17, P3) |
| App settings: `desktop/crates/model/src/lib.rs` (`Settings`), `settings.set`, the boot snapshot | The "onboarding done" mark | reads / writes | Not a per-daemon workbench key |
| Host contract: `packages/workbench/src/host/types.ts` | A new optional member for the onboarding; the browser host does not have it (D1) | consumes | Amends `swe/architecture/workbench-host-adapter.md` |
| Daemon registry: `HostDaemons` (`add`, `remove`, `switchTo`, `local`, `remote`), `packages/workbench/src/features/daemons/` | The daemon step adds an entry, makes it the one in use, follows its state, removes it after a failed attempt; it reuses the dialog's forms and state texts (D21, P4, P10) | reads / writes | `switchTo` reloads the page today: the step's state must survive that, or the switch must not reload |
| Extension packs: `packages/server/src/extensions/` (`curated-packs.ts`, `extensions-service.ts`, `sync-executor.ts`, `extensions-rpc.ts`), `packages/cli/src/extensions-commands.ts` | `molagent` renamed `science` (D8); deselecting uninstalls (D22, P14); "Scientist" adds `science` (D11) | changes | A daemon whose `config.json` or `PI_STUDIO_EXTENSION_PACKS` still names `molagent` reports an unknown pack; no alias (project rule). The request answers only at the end and sends no progress (D13) |
| Settings dialog: `packages/workbench/src/features/settings/settings-categories.ts` | A new "Extensions" category for every client with a Settings dialog, gated by the daemon's `extensionPacks` capability (D14) | consumes | The first use of the pack RPCs in the window |
| Viewer settings: `packages/workbench/src/viewer-plugins/viewer-settings-store.ts`, `ViewersPanel.tsx`, `docs/MOLVIEWER_DECOUPLING.md` § 4.4 | The molecule viewer's default becomes off (D10, P1, P2); "Scientist" writes "on" | changes | Rewrites the stated rule "absent row = enabled" for this viewer; the PDF viewer stays on by default |
| Model providers: `packages/workbench/src/features/provider-auth/` | The provider step shows the same list and login flows (D5, P5) | consumes | |
| Native menu (Help) | A "Show the welcome tour" item (D18) | emits | |
| Scripted runs: `--control`, `--config-dir`, `ui.inspect` (`desktop/crates/shell/src/control.rs`), `desktop-release.yml` (`update-check`), `scripts/snapshot.mjs` | No onboarding unless `--onboarding`; commands to read and drive the steps (P9) | changes | The release's update check must keep passing without a person |
| Minimum daemon version, `desktop/daemon-pin.json`, the committed version floor | Raised to the daemon release with the pack changes (P11, P12) | changes | Needs the floor raised in the same pull request (release rules) |
| Bundled assets: `desktop/apps/pistudiodesktop`, `desktop/ATTRIBUTION.md`, the CSP in `tauri.conf.json` | Welcome images bundled in the app; no CSP change (D24) | writes | They add to the installer's size |
| Older specs: `swe/features/app-navigation-screens.md`, `swe/features/desktop-app.md`, `swe/features/preinstalled-extensions.md` | Marked as replaced or amended (P18, D22) | writes | |

## Edge cases & failure modes
| Area | Condition | Decided behavior | Decision |
|------|-----------|------------------|----------|
| inputs | A wrong address, link, host or password in the daemon step | The Daemons dialog's own checks and messages (P10) | P10 |
| inputs | The prefilled name is already taken | The form's existing "name taken" message; the person changes it | P10 |
| inputs | A welcome image is missing or fails to load | The screen shows its headline and text; the layout keeps the image's space | D4 |
| identity & access | "Scientist" on a daemon other people use | Applied anyway, additions only; every client of that daemon gets the pack and the viewer | D11 |
| identity & access | Who may change packs in Settings → Extensions | Any client connected to the daemon, as for Settings → Skills | D14 |
| identity & access | A wrong daemon password or SSH password | A failure of the daemon step: reason, Retry, "Choose another" | D21 |
| state | An install that already has a working daemon | The daemon step is skipped | D20 |
| state | That daemon cannot be reached | The onboarding ends into the workbench and the Daemons dialog; "done" is recorded | D26 |
| state | The daemon already has `science` selected, or the viewer already on | Nothing changes; the summary shows the pack's current state | D11 |
| state | The daemon already has a model credential | The provider step is skipped | P5 |
| state | The chosen SSH host already runs a current daemon | It is used as it is; nothing is installed | P4 |
| state | Windows | "This machine" is disabled with the reason | P8 |
| state | A daemon with automatic extension install turned off | The pack is selected, not installed; the summary and the panel say why | P13 |
| state | A second launch while the onboarding is open | n/a — a second launch focuses the running window, as today | |
| timing | Quit before a daemon is connected | The next launch starts from the first screen; an entry added for the attempt is removed at that start (confirmed at the readout) | D16, D21 |
| timing | Quit after the connection, before the provider step | No onboarding again; the hint in an empty chat remains | D16 |
| timing | Quit at the moment of connection, before the persona's requests were sent | The "Scientist" choice is lost; Settings → Extensions and Settings → Viewers remain (confirmed at the readout) | D14, D16 |
| timing | Quit, or a dropped connection, while the pack installs | The daemon finishes; the result is in Settings → Extensions | P15 |
| timing | The person wants another choice during a download or an SSH install | Not offered until the step fails or reaches its time limit | D27 |
| timing | The pack is still installing when the person leaves the summary | A toast when it ends; the panel shows the state | P6 |
| timing | Retry of a failed pack install | The same request again; packages already installed are not reinstalled | P6 |
| scale | n/a — one person, one daemon, two packs, five screens. The Daemons list's limit of 64 entries is shown by the form | | |
| dependencies | No network on this machine | "This machine": the download fails, with Retry. Address, link and SSH on a local network still work | D21 |
| dependencies | No network on the daemon's host, or the pack's source unreachable or unreadable | The pack fails with the daemon's reason (`network`, `unauthorized`, …); the molecule viewer is on anyway | P7, D9 |
| dependencies | A daemon older than the app's minimum, at an address or behind a link | Refused as too old, as today | P11 |
| dependencies | The provider login fails or is abandoned | The step's own error; Skip stays available | D5 |
| data lifecycle | Installs from before the feature | They see the onboarding once | D15 |
| data lifecycle | Daemons from before the feature where nobody changed the molecule viewer's switch | The viewer is off after the update; tabs that showed it behave as with a viewer switched off today | P2 |
| data lifecycle | A daemon whose configuration still names the pack `molagent` | The daemon reports an unknown pack, as for any unknown name; the owner renames it by hand | D8 |
| data lifecycle | The app's settings file is reset | The mark is lost: the onboarding is shown once more | D15 |
| observability & ops | Scripted runs | No onboarding unless `--onboarding`; its state is readable and its steps can be driven | P9 |
| observability & ops | A failure in a step | Shown on the step with the existing reason texts; the daemon's and the app's logs as today | D21 |
| observability & ops | Rollback to an older app build | It ignores the mark and behaves as before; a selected `science` pack and the viewer's "on" stay on the daemon | |

## Non-functional constraints
| Concern | Constraint / decision |
|---------|-----------------------|
| Performance / volume | The first screen appears without waiting for a daemon or the network. The welcome images are bundled; their total size is to be kept small (a budget is set in the spec) |
| Security & authorization | No new permission for the page beyond the commands the feature lists. Secrets entered in the daemon step go where the Daemons dialog puts them (the secret store); provider credentials go where Settings → Model Providers puts them (the daemon's host) |
| Privacy | Nothing new is sent (D25). No message about usage data (the decision of 2026-11-25 stands) |
| Backward compatibility | None kept: the pack is renamed with no alias (D8), the viewer's default changes with no migration (P2), the minimum daemon version rises (P11) |
| Rollout / feature flag | No flag. The daemon release first, then the desktop release (P12). pi-molagent's repository is public before that (D9) |
| Observability | The onboarding's state in `ui.inspect`; step failures use the existing reason codes (P9) |
| Rollback | An older app build ignores the mark; nothing on a daemon is undone |

## Deferred
- An "open a folder" step that lands the person in a chat (D5).
- A theme choice in the onboarding (D19).
- Resuming at the step reached after a quit (D16).
- Video files in the welcome screens (D24).
- Counting personas or onboarding steps in the usage data (D25).
- A stored persona, and applying it to daemons added later (D12, D14).
- Downloading the daemon in the background during the welcome screens (P3).
- Running the whole onboarding again from Settings (D18).
- "Choose another" during a wait, and a total time limit for the download (D27).

## Open questions — TODO(verify)
- [x] The raw idea names a `science` pack that includes pi-molagent; the code has only `core` and `molagent` — answered in round 1: D8.
- [x] "Scientist: the molecule viewer is enabled" implies it is off otherwise, but it is on for everyone today — answered in round 2: D10 (the default changes to off).
- [x] Are there two personas or three? — answered in round 1: D7.
- [ ] `github.com/avatsaev/pi-molagent` is public before the release that carries the onboarding (D9) — owner: engineer.
- [x] The persona belongs to the person, the packs and the viewer switch to a daemon — answered in round 2: D11, D12.
- [x] D15 shows the onboarding to installs that already have daemons. What does the daemon step show there? — answered in round 4: D20 (skipped).
- [ ] Which stored fact tells "an install that already has a working daemon" (D20) from a new folder on which the onboarding was quit before a daemon was chosen (D16)? The second must still get the daemon step, or it would download a daemon without asking — owner: agent (scope).
- [ ] `switchTo` reloads the page: does the daemon step keep its state across the reload, or does making an entry current stop reloading during the onboarding? — owner: agent (scope).
- [ ] The size budget for the bundled welcome images — owner: agent (scope), engineer (the media).
- [ ] Is there a Help menu on all three systems to hold "Show the welcome tour"? — owner: agent (scope).

## Acceptance criteria (draft)
- [ ] Given a new configuration folder, when the app starts, then the onboarding fills the window, no daemon is downloaded and no connection is attempted until a daemon is chosen (D17, P3).
- [ ] The welcome screens number five, each with a headline, an image and text; "Skip intro" goes to the persona screen; no screen plays a video file (D2, D6, D23, D24).
- [ ] The persona screen has "Coding" preselected and cannot be skipped; the daemon step cannot be skipped (D6, D7).
- [ ] For each of the four choices (this machine, SSH with no daemon on the host, an address, a pairing link), the step ends connected, without the Daemons dialog (D3, P4, P10).
- [ ] Given a failing choice (an unreachable host, a wrong link, a wrong password, a failed download), then the step shows the reason with Retry and "Choose another"; after "Choose another" the Daemons list holds no entry of the failed attempt (D21). During the wait "Choose another" is not shown (D27).
- [ ] Given "Scientist" and a connected daemon, then the daemon's selection holds `science` in addition to what it held, the molecule viewer is on, and the onboarding did not wait for the install (D11, D13). Given the install fails, then the viewer is still on and the summary offers Retry (P6, P7).
- [ ] Given "Coding", then no request changes the daemon's packs or viewer settings (D10).
- [ ] Given a daemon without a model credential, then the provider step is shown and can be skipped; given one with a credential, it is not shown (D5, P5).
- [ ] Given a quit before the daemon is connected, then the next launch shows the first screen and the Daemons list holds no entry of the attempt; given a quit after, then no onboarding (D16, D21).
- [ ] Given an install from before the feature with a working daemon, then it sees the welcome and persona screens once, no daemon step, and ends connected to its daemon (D15, D20); given that daemon is unreachable, then the workbench and the Daemons dialog appear and the onboarding is not shown at the next launch (D26).
- [ ] On Windows "This machine" is disabled with its reason (P8).
- [ ] Given a start with `--control` or `--config-dir`, then no onboarding is shown and the release's update check passes unchanged; with `--onboarding` it is shown and can be driven without a person (P9).
- [ ] Help → "Show the welcome tour" shows the five screens over a connected workbench and leaves the connection open (D18, P17).
- [ ] Settings → Extensions lists the connected daemon's packs with their state; `core` has no switch; switching `science` on installs it; switching it off removes its packages from the daemon's Pi and leaves a package the person changed by hand (D14, D22, P14).
- [ ] The daemon knows the pack as `science` and no longer as `molagent` (D8).
- [ ] Given a daemon with no stored viewer row, then molecule files do not open in the molecule viewer and PDF files open in the PDF viewer (D10, P1, P2).
- [ ] Nothing about the onboarding is sent as usage data (D25).
- [ ] The browser client shows no onboarding (D1).
- [ ] Live, once per system available: a new folder through each of the four choices, with "Scientist" once against a daemon that can reach pi-molagent's repository (D9).

## Round log
| Round | Theme | Summary |
|-------|-------|---------|
| 0 | recon | Raw idea recorded (D1–D4); the code read; four contradictions between the idea and the code listed as blocking questions |
| 1 | outcome & scope | The onboarding ends after a skippable model-provider step (D5); only the welcome screens can be skipped (D6); two personas (D7); `molagent` is renamed `science` (D8); pi-molagent becomes public before the release (D9) |
| 2 | data: persona and daemon | The molecule viewer becomes off by default, "Scientist" turns it on (D10, against the agent's recommendation); the persona is applied additively and without asking, to the onboarding's daemon only (D11, D12); the pack installs in the background (D13); a new Settings → Extensions panel, the persona is not stored (D14) |
| 3 | state & shape | Everyone sees it once, existing installs too (D15, against the agent's recommendation); "done" at the moment the daemon is connected (D16); the whole window (D17); a Help-menu replay of the welcome screens only (D18); no theme choice (D19). P1–P3 shown, no objection |
| 4 | daemon step, failures, panel, content | An install with a working daemon skips the daemon step (D20); a failed attempt's entry is removed on "Choose another" (D21); switching a pack off uninstalls it (D22); five welcome topics (D23). P4–P10 shown, no objection |
| 5 | edge cases & constraints | Images and animated images only (D24); nothing new in the usage data (D25); an unreachable existing daemon ends the onboarding into the workbench (D26); no "Choose another" during a wait (D27, against the agent's recommendation). P11–P18 shown, no objection. Happy path, integration points, edge cases, constraints and acceptance written |
| readout | confirmation | The engineer confirmed D1–D27 and P1–P18, and the four derived consequences shown with the readout (D27's wait with no total limit, removal of an unconnected entry at the next start, the lost "Scientist" choice on a quit at the moment of connection, no alias for `molagent`) |
| 6 | science work step, branding (2026-12-06) | `/molagent:onboarding` runs inside the onboarding through a temporary agent, deleted afterwards (D28, D29); molagent's sharing question as is (D30); `/molagent:init` stays in a chat (D31); no Skip while the pack installs (D32); on PR #75 (D33); "Scientist" renames the app to "MolAgent" in the toolbar and the window title, stored, no later switch (D34). Built in sprint 164 (2026-12-06). Spec: `features/desktop-onboarding.md` § Addition 2026-12-06 |
| 7 | research interests (2026-12-15) | The PM's request reviewed: native category step instead of molagent's command (D35), PM wording kept (D36), empty categories shown (D37), loose coupling (D38). Planned in sprints 193–197. Spec: `features/desktop-onboarding.md` § Addition 2026-12-15, `features/skill-categories.md` |

## Handoff to scope
(Confirmed with the readout on 2026-11-30.)

| Spec file to produce | Fed by brief sections |
|----------------------|-----------------------|
| `swe/features/desktop-onboarding.md` | Goals, Non-goals, Happy path, Decisions (D1–D7, D12, D13, D15–D21, D23–D27; P3–P10, P16, P17), Data & state, Edge cases, Non-functional constraints, Acceptance criteria, Open questions |
| `swe/features/extension-packs-settings.md` (the `science` pack, uninstall on deselect, Settings → Extensions) | Decisions (D8, D9, D11, D14, D22; P11–P15), Integration points, Edge cases; it amends `swe/features/preinstalled-extensions.md` |
| `swe/features/molecule-viewer-default.md` (the molecule viewer's default; `docs/MOLVIEWER_DECOUPLING.md` § 4.4 is amended when it is built, since that document describes the code) | D10, P1, P2 |

The project keeps specs in `swe/features/` and `swe/architecture/` (`swe/av-swe.config.json`). The host contract's new member is recorded in the feature spec and folded into `swe/architecture/workbench-host-adapter.md` when built; P18 marks the two older specs.
