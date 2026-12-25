# Feature — Desktop onboarding

> **Partly retired:** the "pairing link" daemon choice was removed with the relay
> ([sunset-relay-web-client.md](sunset-relay-web-client.md)). The rest is current.

> **Status: built 2026-11-30 (sprints 159–163); checked live on Linux, not yet on macOS and Windows.** The
> items of § Acceptance still open are marked there (SSH choice, the Help menu's tour end to end, the provider
> step with a credential, the release's `update-check`, Windows/macOS runners, usage data). **Addition
> 2026-12-06** (§ Addition: the science work step and the app name, grill round 6 D28–D34): built
> 2026-12-06 (sprint 164), checked live on Linux. **Addition 2026-12-15** (§ Addition 2026-12-15: research
> interests, grill round 7 D35–D38): planned in sprints 193–197; it replaces S1–S9 and the summary rows of S8. From the grill
> [../grills/desktop-onboarding.md](../grills/desktop-onboarding.md) (5 rounds, confirmed by the owner on
> 2026-11-30): D1–D27 are the owner's, P1–P18 were proposed by the agent and confirmed at the readout.
> O1–O16 are proposed in this document; where one refines a D or P decision the table says so. C1 corrects a
> premise of P11 that the code does not bear out.
> **Compatibility is not a concern** (owner, 2026-11-22).

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [extension-packs-settings.md](extension-packs-settings.md) (the `science` pack, uninstall on
> deselect, Settings → Extensions), [molecule-viewer-default.md](molecule-viewer-default.md) (the molecule
> viewer off by default), [desktop-daemon-registry.md](desktop-daemon-registry.md) (registry, `boot`,
> `settings.json`, the Daemons screen, the native menu), [desktop-relay-ssh.md](desktop-relay-ssh.md) and
> [desktop-ssh-daemon-install.md](desktop-ssh-daemon-install.md) (SSH entries, host keys, remote install),
> [single-binary-daemon.md](single-binary-daemon.md) (the pinned download, `ensure_binary`),
> [provider-auth-ui.md](provider-auth-ui.md) (the provider list and login dialog),
> [desktop-usage-data.md](desktop-usage-data.md) (scripted runs, D10 there),
> [../architecture/workbench-host-adapter.md](../architecture/workbench-host-adapter.md) (the host contract;
> amended here)
> Desktop rules: `desktop/AGENTS.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md`
> Replaces: the `/welcome` route and the onboarding parts of [app-navigation-screens.md](app-navigation-screens.md),
> and "Use this computer" / `desktopDaemonMode` of [desktop-app.md](desktop-app.md) (never built; P18).

## Purpose

Today the desktop app's first launch shows the empty workbench and, without asking, downloads (57–68 MB),
installs and starts a daemon on this machine. Nothing explains the product, the other places a daemon can
run, the missing model credential, or the scientific tools.

This feature puts an onboarding in front of the first launch. It fills the window and walks through five
welcome screens, a persona choice ("Coding" or "Scientist"), the choice of where the daemon runs (this
machine, an SSH host, an address, a pairing link), a model-provider step, and a summary. Nothing is
downloaded and nothing connects until a daemon is chosen. "Scientist" adds the `science` extension pack to
the chosen daemon and turns its molecule viewer on.

Out of scope: the browser client (D1); an "open a folder" step (D5); a theme choice (D19); resuming at the
step reached (D16); video files (D24); usage data about the onboarding (D25); a stored persona (D12, D14);
downloading the daemon during the welcome screens (P3); re-running the whole onboarding (D18); "Choose
another" during a wait and a total download limit (D27).

## Decisions

### From the grill

| # | Decision |
|---|----------|
| D1 | The desktop app shows it, at its first launch. Not the browser client |
| D2 | Order: welcome screens (at most 5; each a headline, an image, a few sentences), persona, where the daemon runs |
| D3 | Daemon choices: this machine (installed by the app), an SSH host (installed by the app), an address, a relay pairing link |
| D4 | Welcome images and texts are placeholders; the owner replaces them |
| D5 | It ends after a skippable "Connect a model provider" step. No "open a folder" step |
| D6 | Only the welcome screens can be skipped ("Skip intro"). The persona has a preselected default; the daemon choice is required |
| D7 | Two personas: "Coding" (default) and "Scientist" (the pi-molagent user) |
| D8 | The `molagent` pack is renamed `science` (see [extension-packs-settings.md](extension-packs-settings.md)) |
| D9 | pi-molagent's repository is public before this ships; an install failure has no special case |
| D10 | The molecule viewer is off by default; "Coding" writes nothing; "Scientist" turns it on (see [molecule-viewer-default.md](molecule-viewer-default.md)) |
| D11 | "Scientist" is applied without asking, additions only: `science` is added to the selection, the viewer turned on; nothing deselected or switched off |
| D12 | The persona is applied once, to the onboarding's daemon only |
| D13 | The pack installs in the background; the onboarding moves on |
| D14 | The persona is a one-time shortcut, not stored. Settings → Extensions is where packs change later |
| D15 | Everyone sees it once, including installs from before the feature |
| D16 | "Done" is recorded when the chosen daemon is connected. A quit before that starts again from the first screen |
| D17 | It fills the window. The workbench is not shown and nothing connects until a daemon is chosen |
| D18 | Help → "Show the Welcome Tour" replays the welcome screens only |
| D19 | No theme choice |
| D20 | An install that already has a working daemon skips the daemon step |
| D21 | A failed daemon choice shows the reason, Retry and "Choose another"; the failed attempt's entry is removed on "Choose another"; "This machine" always stays |
| D23 | Five welcome topics (§ 4) |
| D24 | Still and animated images (WebP) only, no video files |
| D25 | Nothing new is sent as usage data |
| D26 | An existing install whose daemon cannot be reached ends the onboarding into the workbench and the Daemons dialog; "done" is recorded there |
| D27 | "Choose another" only after a failure or a time limit, not during a wait |
| P3 | The local daemon is downloaded only after "This machine" is chosen |
| P4 | Choosing SSH is the agreement to install: a host without a daemon gets it, an old one is updated, a stopped one is started |
| P5 | The provider step is skipped when the daemon already has a credential; it shows Settings → Model Providers' list and login flows |
| P6 | The summary shows the daemon, the provider state and, for "Scientist", the pack's state; a pack still installing or failing after that gives a toast, and Settings → Extensions shows it |
| P7 | The viewer is turned on even when the pack fails |
| P8 | On Windows "This machine" is disabled with the reason |
| P9 | Scripted runs (`--control`, `--config-dir`) show no onboarding; `--onboarding` forces it (refined by O13, O14) |
| P10 | The address, link and SSH forms are the Daemons dialog's, with the name prefilled |
| P16 | Keyboard: Enter continues, Back and Alt+Left go back, the welcome screens have dots and take the arrow keys; it works at the window's minimum size; "reduce motion" stops animations |
| P17 | The tour replay opens over the workbench and does not touch the connection |

D22, P1, P2, P11–P15 belong to the two dependent specs.

### Proposed here

| # | Point | Decision | Why |
|---|-------|----------|-----|
| O1 | Where the onboarding's state lives | `settings.json` gains `onboarding` (an object written by the app only, never by `settings.set`): `stage` (`"new"`, `"existing"`, `"done"`) and `attempt` (the id of an entry the onboarding added and has not connected yet). The usage ID's pattern (`Storage::set_usage_id`) | D16 needs a mark per configuration folder; the per-entry workbench keys cannot hold it |
| O2 | New folder or existing install (open question of the grill) | At the first launch of a build with the feature, when `onboarding` is absent, Rust classifies the folder once and stores the result before the page boots: `"existing"` when the folder shows prior use (a registry entry other than "This machine", a `lastUsedId`, any file in `daemon-state/`, or any key under `settings.json`'s `workbench`), else `"new"`. The stored stage is never re-derived | `daemons.json` exists before any action, `lastUsedId` is written only on a switch, and `bin/current` lives in `$PI_STUDIO_HOME`, not in the folder, so no single existing fact answers it. Storing the result makes a quit before the daemon step stable: an existing install is not turned into a new one by its own onboarding, and a new folder never looks "existing" because of an entry the onboarding added |
| O3 | The launch probe (P3, D17) | While the stage is `"new"`, Rust does not run the launch `daemon.local.refresh` (it calls `ensure_binary`, which downloads). The page does not call `resolveCurrent` until a daemon is chosen | Today the probe alone downloads the binary at every first launch, before the page renders |
| O4 | Making the chosen entry current (open question of the grill) | A new page command `onboarding_select {id}` makes an entry current **without a page reload**, and is refused once the stage is `"done"`, while any daemon connection or transfer is open, or for an unknown id. It runs `Storage::switch` and answers the new entry's stored workbench keys, which the desktop storage adopts | `switchTo` reloads the page, which would drop the persona and the step. During the onboarding nothing is connected and the workbench is not mounted, so the reasons for the reload (flush, transfers, a mounted workbench reading old keys) do not apply. SSH install needs the entry current (`daemon.remote.*` act on the current entry only) |
| O5 | The failed attempt's entry (D21, the readout's "removed at the next start") | The page records an added entry with `onboarding_attempt {id}` before making it current, and clears it (`{id: null}`) when that entry connects. "Choose another" removes the entry (`daemon.remove`) and clears the attempt. At start, while the stage is not `"done"` and `attempt` names an existing entry, Rust removes that entry and clears `attempt` before `boot` answers | One rule for both cases the grill decided; done in Rust so a page that never comes up cannot leave the entry behind |
| O6 | "Done" (D16, D26) | The page calls `onboarding_finish` when the chosen daemon's connection reaches `open` with `server_info`, or, on the D26 path, when the onboarding hands over to the workbench without a connection. Rust writes `stage: "done"` and drops `attempt` | D16 |
| O7 | The native menu during the onboarding | While the stage is not `"done"`, the Daemons menu's entry items, local actions and "Manage Daemons…" are disabled; Help → "Show the Welcome Tour" is disabled too | A menu switch reloads the page (and restarts the onboarding); a local Start would download without the choice |
| O8 | Help menu on macOS (open question of the grill) | macOS has no Help menu today ("Check for Updates…" is in the application menu). The app gains a Help menu on macOS holding "Show the Welcome Tour"; on Linux and Windows the item joins the existing Help menu after "Check for Updates…". The click emits the event `onboarding_tour` to the page | D18; the standard place for it on every system |
| O9 | Where the onboarding's UI lives | In `packages/workbench` (`features/onboarding/`), rendered by `<Workbench>` in place of the shell while the host's `onboarding` member says the stage is not `"done"`; lazy-loaded so the browser bundle does not load it. It reuses `DaemonForm`, the daemon state texts, `ModelProvidersPanel`, `LoginDialog`, the viewer settings store and the connection store | One form, one provider list, one connection path (P5, P10). The browser host has no `onboarding` member (D1) |
| O10 | The connection during the onboarding | `useConnectionBoot`, `useResumeSignal` and the daemon lifecycle reactions do nothing while the onboarding is shown and no daemon is chosen. After the choice the onboarding calls `connectCurrent` itself and follows the daemon state (§ 6). `useDaemonsStore.open` is cleared when the onboarding ends, except on the D26 path | D17; the Daemons dialog is not mounted during the onboarding, and its "open" flag must not surface later by surprise |
| O11 | Time limits for "Choose another" (D27) | Local and SSH: the existing ones (local start 90 s, SSH check 60 s, unpack 120 s, start 90 s; the download fails after 60 s without data). Address and pairing link: 15 s from the first dial without `open` (the relay's own connect limit). A wrong password or a refused link fails at once with its reason | D27 says "after a failure or a time limit"; direct connections reconnect forever today, so they need one |
| O12 | The persona's requests (D11, D13, P7) | On `open` for the onboarding's daemon with "Scientist": first the viewer (`molviewer` on, through the viewer settings store), then `setExtensionPacks([...selected, "science"])` with the SDK's 15-minute limit, held in a workbench store so it outlives the onboarding. "Coding" sends nothing | The viewer is quick and independent of the install; the store lets the summary and the later toast read the same promise |
| O13 | Scripted runs (P9) | A run started with `--control` or `--config-dir` (or their environment forms) behaves as stage `"done"` without writing anything, unless `--onboarding` is given | The release's `update-check` and the platform checks start the app this way with fresh folders |
| O14 | `--onboarding` (P9) | Shows the onboarding whatever the stored stage, in any run. With no stored stage it classifies as O2; with `"done"` stored it uses the O2 classification again, without storing it. Finishing writes `"done"` as usual | The owner can see it on his own folder (existing path) or on a fresh one (`--onboarding --config-dir <new>`, new path) |
| O15 | Automation (P9 "commands to read and drive the steps") | `ui.inspect` gains an `onboarding` part: `{stage, forced, attempt?}`. The steps are driven through the page with WebDriver, as the platform checks drive the page today; each step's root carries `data-onboarding-step="welcome-<n>" | "persona" | "daemon" | "provider" | "summary"` | Rust does not know the page's step; the platform checks already drive the page by WebDriver (`page-ui.mjs`) |
| O16 | Welcome image budget (open question of the grill) | Each screen has a still WebP (shown at most 720 × 405 CSS pixels, stored at 1440 × 810) and may have an animated WebP of the same size. Each file ≤ 400 KiB, all files together ≤ 2 MiB; a test enforces both. The placeholders are plain generated images well under that | The images are bundled into every installer and, through the shared workbench, into the browser build's assets |
| C1 | Correction of P11 ("an older daemon at an address or behind a link is refused as too old, as today") | Today such a daemon is not refused: it connects and the app shows the outdated-daemon toast (`useOutdatedDaemonNotice`). The onboarding keeps that: the connection counts, and the summary repeats the warning. "Scientist" on such a daemon fails with the daemon's "unknown pack: science" answer, shown as the pack's failure. Local and SSH daemons the app runs are refused as `outdated` and updated, as today | The code (`use-outdated-daemon-notice.ts`; Rust's `outdated` only for local and remote supervisors). To confirm with the owner at plan time |

## Public contract

### 1. Settings and Rust state

`settings.json` (`crates/model`, `Settings`):

| Key | Shape | Absent | Written by |
|-----|-------|--------|------------|
| `onboarding` | `{ stage: "new" \| "existing" \| "done", attempt?: string }` | classified at start (O2) | the app only (O1); `settings.set` refuses it as an unknown key |

Rules:

- The classification (O2) and the attempt cleanup (O5) run when storage opens, before `boot` answers, and
  are written to `settings.json` then. A failed write leaves the value in memory for this run (the
  onboarding still shows) and adds the existing `file_reset`-style notice only if the file was set aside;
  otherwise it logs a short code.
- An unreadable `onboarding` value (wrong type, unknown stage) is treated as absent.
- A rolled-back app build keeps `onboarding` as an unknown key (written back unchanged).

### 2. Page commands and events

New Tauri commands (added to `build.rs` and `capabilities/default.json`, never reachable from automation):

| Command | Params | Answer | Refusals |
|---------|--------|--------|----------|
| `onboarding_attempt` | `{ id: string \| null }` | `null` | `done` (stage is `"done"`), `not_found` |
| `onboarding_select` | `{ id: string }` | `{ storage: { [key]: string } }`: the new current entry's workbench keys | `done`, `not_found`, `busy` (a daemon connection or a transfer is open) |
| `onboarding_finish` | `{}` | `null` | none; idempotent |

New event: `onboarding_tour` (no payload), emitted by the Help menu item (O8).

`boot` gains `onboarding: { stage: "new" | "existing" | "done", forced: boolean, localDownloadBytes?: number }`:
`stage` is the effective stage of this run (O13, O14); `localDownloadBytes` is the pinned archive's size for
this system, absent where "This machine" is unsupported.

`ui.inspect` gains `onboarding: { stage, forced, attempt? }` (O15).

### 3. The host contract (workbench)

One optional member of `WorkbenchHost` (amends `workbench-host-adapter.md`); the browser host has none:

```
onboarding?: {
  current(): { stage: "new" | "existing" | "done"; forced: boolean; localDownloadBytes?: number };
  setAttempt(id: string | null): Promise<void>;
  select(id: string): Promise<void>;          // O4; the desktop storage adopts the answered keys
  finish(): Promise<void>;                     // O6; current().stage is "done" after it
  onTourRequest(listener: () => void): () => void;   // O8
}
```

`DaemonForm` gains optional props: `kind` (fixes the kind and hides the kind selector), `initialName`, and
`onSaved` receives the added `DaemonEntryView` (its `id`) on add. The Daemons dialog's use is unchanged.

### 4. Screens

Every screen: a title, content, a footer with Back (except the first) and the primary button. The layout
works from the window's minimum size (480 × 320) up, scrolling its content when needed (P16).

| Step | `data-onboarding-step` | Content | Primary | Other |
|------|------------------------|---------|---------|-------|
| Welcome 1–5 | `welcome-1` … `welcome-5` | headline, image, 2–4 sentences, five dots | Continue (last: "Get started") | "Skip intro" → persona; dots and ←/→ move between screens |
| Persona | `persona` | "Choose your workspace": two cards, "Coding" preselected (R11) | Continue | Back |
| Daemon | `daemon` | four cards; then the chosen kind's form (address, link, SSH) or nothing (this machine); then progress | Connect (Continue for "This machine") | Back before a choice is submitted; Retry and "Choose another" after a failure (D21, D27) |
| Provider | `provider` | the provider list with its login buttons | Continue (enabled once one provider is configured) | Skip |
| Interests | `interests` | Scientist only: the wait, then the research-interest checkboxes (R1–R10) | Continue | — |
| Summary | `summary` | the daemon (name, connection, version), the provider state, for "Scientist" the pack's state and the categories (R9) | "Start using <app name>" (R9) | Retry on a failed pack |

Welcome topics (D23; texts are placeholders the owner replaces, D4):

1. What Pi Studio is: the Pi coding agent, run by a daemon on a machine you choose.
2. Many sessions side by side: workspaces, split panes, tabs; agents keep running when the window is closed.
3. Everything around the agent in one window: files and viewers, diffs and git, terminals.
4. Your models: providers, thinking levels, skills and extensions.
5. Anywhere: this machine, a server over SSH, or a pairing link.

Persona cards (texts as of the addition 2026-12-15, R11; the internal ids stay `coding` and `scientist`):

- **Coding** (`</>` icon) — AI-assisted software development and general-purpose coding.
- **Computational Chemistry - MolAgent** (atom icon) — AI-assisted molecular simulations, computational chemistry
  and materials research.

Daemon cards:

| Card | Text | Disabled when |
|------|------|---------------|
| This machine | Runs the daemon here; the app downloads it (about `localDownloadBytes` MB) | `localDownloadBytes` absent (Windows, P8): "This system cannot run a local daemon yet" |
| SSH host | Installs and runs the daemon on a server you reach over SSH | — |
| Address | A daemon already running at a network address | — |
| Pairing link | A daemon reached through a relay, from `pi-studio daemon pair` | — |

The forms are `DaemonForm` with `kind` fixed (P10). Name prefill: SSH — the host alias (today's
`chooseSshHost`); address — the address's host part while the name has not been edited; pairing link —
"Paired daemon". A taken name shows the form's existing message.

Progress texts are the Daemons screen's (`localStateView`, `remoteStateView`): "Downloading the daemon ·
42 %", "Installing the daemon", the SSH stages, then "Connecting".

Media (D24, O16): `<picture>`-like choice in code: the animated WebP when present and
`prefers-reduced-motion` is not `reduce`, else the still one. A missing or broken image leaves its box with
the headline and text intact. Images are imported assets of `features/onboarding/`; `desktop/ATTRIBUTION.md`
records them as the project's own.

### 5. Keyboard and focus (P16)

Enter activates the primary button unless focus is in a text field that handles Enter; Alt+Left and Back go
back; ←/→ move between welcome screens when focus is not in a field; focus moves to each step's title on
entry; the cards are a radio group (arrow keys, Space). The tour replay closes with Esc.

## Behavior & algorithms

### Start (Rust, before `boot` answers)

```
open storage
if settings.onboarding is absent or unreadable:
    stage = "existing" if folder_shows_prior_use() else "new"        // O2
    store { stage }
if settings.onboarding.stage != "done" and attempt names an existing entry other than "local":
    remove that entry; clear attempt; store                          // O5
effective = settings.onboarding.stage
forced = args.onboarding
if forced and effective == "done": effective = classify again (O2), not stored     // O14
if scripted run and not forced: effective = "done"                   // O13
if effective == "new": skip the launch daemon.local.refresh          // O3
menu: disable Daemons items and the tour item while effective != "done"           // O7

folder_shows_prior_use():
    registry has an entry whose kind != local
    or registry.lastUsedId is set
    or daemon-state/ holds any file
    or settings.workbench has any key
```

### The page

```
boot → host.onboarding.current().stage
if stage == "done": render the workbench as today
else: render <Onboarding> (lazy) in place of the shell; connection boot hooks idle (O10)

Onboarding(stage):
    welcome 1..5 (Skip intro → persona)
    persona = "coding" (preselected) | "scientist"
    if stage == "new":   daemon step (below)
    else:                connectCurrent(); wait as in "follow" below
                         on failure or time limit: finish(); hand over to the workbench with
                         useDaemonsStore.open = true; apply the persona if this daemon connects
                         later in this run (D26)
    on open (server_info received):
        finish()                                                    // O6, D16
        apply(persona)                                              // O12
        provider step unless skipped (below)
        summary
    "Start using Pi Studio" → unmount the onboarding, mount the workbench; clear useDaemonsStore.open

daemon step:
    choice "this machine":
        select("local")                       // no-op when already current
        connectCurrent()                      // resolveCurrent → ensure_binary, start (autoStartLocalDaemon is
                                              //   on by default; the onboarding starts it with local.start when
                                              //   the setting is off, since the choice is the agreement)
    choice address | link | ssh:
        entry = daemons.add(form)             // the form's own checks and errors
        setAttempt(entry.id); select(entry.id)
        connectCurrent()
        ssh: follow the remote state:
            not_installed → remote.install(); outdated → remote.update(); stopped → remote.start()    // P4
            running → connectCurrent() again if the connection is idle
    follow:
        failure = local failed | remote failed | remote unsupported | transport error with a code
                  (auth_failed, invalid_link, host_key refused, …) | time limit (O11) reached
        on failure: show reason (the existing texts) + Retry + "Choose another"
            Retry: the same action again (local: local.start / refresh; ssh: the action of the state;
                   address and link: connectCurrent())
            Choose another: if the attempt entry is set: daemons.remove(it); setAttempt(null)
                            back to the cards; select("local") is not needed (remove clears current;
                            the next choice selects)
        on open: setAttempt(null)

provider step:
    if not features.providerAuth: skip
    list = listProviderAuth()
    if any provider configured == true or "unknown": skip                         // P5
    else show ModelProvidersPanel + its own LoginDialog (the Settings dialog is not mounted)
    list failure: show the error with Skip

apply("scientist"):
    viewerSettings.setEnabled("molviewer", true)            // P7: independent of the pack
    packs.start(setExtensionPacks([...selected, "science"])) // background store; the summary reads it
apply("coding"): nothing

pack state for the summary and the toast (P6, extension-packs-settings.md § report):
    in flight                         → "Installing the science tools…"
    ok and every science entry installed → "Installed"
    ok, autoSync false, entries pending  → "Not installed: automatic installs are off on this daemon"
    ok:false (incl. "unknown pack: science"), or a science failure in the report, or a timeout/rpc error
                                      → "Could not install: <reason>" + Retry (syncExtensionPacks)
    settles after the onboarding ended → toast with "Open Settings" (Extensions)
```

### The tour replay (D18, P17)

`onTourRequest` opens a modal with the five welcome screens over the workbench; Close, Esc or "Get started"
close it. It reads no host state and sends nothing.

## Addition 2026-12-06 — the science work step and the app name (grill round 6: D28–D34)

> **S1–S9 are superseded by R1–R12 (§ Addition 2026-12-15).** N1–N5 (the app name) stay in force.

pi-molagent 2.0 added `/molagent:onboarding`. It asks the kinds of work the user does (`select`
dialogs: one kind at a time, then "Done"; "Something else" asks an `input`; then a sharing question) and
writes `profile` and `sharing` into the user's `molagent.json` in Pi's agent folder (a backup first), then
reloads; only the skills of the chosen kinds load. Escape on any question writes nothing. In RPC mode
its dialogs reach the daemon's clients as `agent_ui_request`.

**Seen on 2026-12-06** (a scratch `npm start`-style daemon, pi-molagent 2.0.1, no model credential):
`setExtensionPacks(["core","science"])` installed in 1.1 s; a new `pi` agent in the home folder answered
`listCommands()` in 1.7 s with `molagent:onboarding` (`source: "extension"`); `send("/molagent:onboarding")`
produced three `select` requests (work, work with "Done", sharing); answering them wrote
`profile.work: ["molecular-dynamics"]` and `sharing` (all false), molagent's reload pushed a `setStatus`, and the
agent went `idle` (the inline command's end signal). `delete()` while a dialog was pending resolved it
`aborted`, wrote nothing and left no `pi` process. molagent's summary message (`sendMessage` with a
`customType`) does not reach the timeline.

### Decisions (proposed here; the D numbers are the grill's)

| # | Point | Decision | Why |
|---|-------|----------|-----|
| S1 | Where | A step `science` (`data-onboarding-step="science"`, title "Your science work") after the provider step (or where the provider step is skipped), before the summary. Not in the tour replay | D28 |
| S2 | When it is entered | Persona "Scientist", the onboarding's daemon connected (never on a D26 hand-over), the daemon advertises `extensionUi`, and `server_info.homeDir` is known. Otherwise the provider step goes straight to the summary, as today | The command needs a `pi` agent, dialogs, and a folder to run in |
| S3 | The wait (D32) | While the persona's pack request (`pack-install-store`) is in flight: "Installing science tools…" with a progress indicator. No Skip, no Back, no Continue. No time limit of its own: it ends with the request (the SDK's 15 min) | D32 |
| S4 | Install failed | `packState` says failed, or the request rejected: the step ends by itself, outcome `unavailable`. The summary's pack line and Retry are unchanged | Nothing to run |
| S5 | The run | `createAgent({config: {provider: "pi", cwd: homeDir}, labels: {"pi-studio.purpose": "onboarding-science"}})`, then `listCommands()`; no command named `molagent:onboarding` → outcome `unavailable`. Otherwise `send("/molagent:onboarding")`; the step shows the agent's pending dialogs one at a time with the workbench's dialog card (`features/agent-ui/AskCard`), in molagent's words (D30). The run ends at the agent's first `agent_update` with status `idle` (or `error`) after the send | pi-studio knows only the command's name (D28) |
| S6 | Outcome | `answered`: the run ended and no dialog of it was dismissed. `dismissed`: one was (Esc twice on a card gives molagent an empty answer; molagent writes nothing). `unavailable` (S4, S5). `failed`: create, list or send rejected, or the agent reported `error`, or the agent vanished | The summary's line |
| S7 | The temporary agent (D29) | Deleted when the run ends, in every outcome. Never listed in the sessions sidebar or any session picker (filtered by the label). A leftover (the window closed or the app quit mid-step) is deleted on the next connection open to that daemon, except the one a running step owns | D29; the probe showed delete is safe mid-dialog |
| S8 | The summary (Scientist only) | Row "Kind of work": `answered` → "Chosen. MolAgent loads the skills for it"; otherwise "Not chosen. Run /molagent:onboarding in any chat". When the command existed (`answered`, `dismissed`): a row "Machine setup": "Run /molagent:init in a chat to set up this machine's programs and cluster" (D31) | D31 |
| S9 | Connection lost during the step | The step keeps showing; the agent-UI controller resyncs pending dialogs on reconnect. If the agent no longer exists after a reconnect: outcome `failed` | Today's dialog behaviour |
| N1 | The app name (D34) | A Rust setting `appName` in `settings.json`: `"molagent"`, else absent (= "Pi Studio"). Written through a new page command `onboarding_app_name` (`{name: "pi-studio" \| "molagent"}`), allowed in any stage including a forced run on a `done` folder; `settings.set` refuses `appName` | D34: app-wide, kept across daemons (the workbench's storage is per daemon entry) |
| N2 | When it is written | When the onboarding ends (`finished` or `handover`): "Scientist" → `molagent`, "Coding" → `pi-studio`. The tour replay writes nothing | D34 |
| N3 | Where it shows | The window title (set by the app at window creation from the setting, so no "Pi Studio" flash, and at once when the command runs) and the toolbar's brand: `boot.app.title` is "MolAgent" or "Pi Studio"; the workbench keeps the shown title in `ui-store` (`appTitle`, initialised from `host.app.title`) and the onboarding sets it when the command resolves. The macOS application menu and the installed app's name stay "Pi Studio" (bundle names) | D34 "the toolbar and the window title" |
| N4 | Host contract | `HostOnboarding.setAppName(name: "pi-studio" \| "molagent"): Promise<void>`; the desktop host calls `onboarding_app_name`. The browser host has no `onboarding` member | One member, desktop only |
| N5 | Automation | `ui.inspect.settings` shows `appName` like the other settings | Checkable in a scripted run |

## Addition 2026-12-15 — research interests (grill round 7: D35–D38)

pi-molagent drops `/molagent:onboarding` and its work profile; its skills are grouped into **skill categories**, a
generic package contract ([skill-categories.md](skill-categories.md)). The science step S1–S9 is replaced by a
native screen of checkboxes, one per category, that sets Pi's skill filters through the daemon. Nothing is sent
anywhere and nothing is written to `molagent.json`. The step knows packs, packages and categories only: no
command, file or source of pi-molagent is named in its logic (skill-categories K1).

### Decisions

| # | Point | Decision | Why |
|---|-------|----------|-----|
| R1 | Where | A step `interests` (`data-onboarding-step="interests"`) after the provider step (or where the provider step is skipped), before the summary: where `science` was. Not in the tour replay | D35 |
| R2 | When it is entered | The persona's plan adds packs (`personaPlan(...).packsAdded` not empty: "Scientist"), the onboarding's daemon is connected (never on a D26 hand-over) and advertises `skillCategories`. Otherwise the provider step goes to the summary; the summary's outcome is then `skipped` for "Scientist" (no flag) | The flag is the only capability the step needs (no `extensionUi`, no home folder) |
| R3 | The wait | As S3: while the persona's pack request (`pack-install-store`) is in flight, "Installing science tools…" with a progress indicator, no buttons, no time limit of its own | D32, kept |
| R4 | Install failed | `scienceWait` (renamed `packWait`) says failed: the step ends by itself, outcome `unavailable` | Nothing to set |
| R5 | What it lists | Once installed: `listSkills()`; the packages of the persona's packs (identities from the pack request's answer) that carry `skillCategories` with at least one category that is not `always` and are not switched off (skill-categories K22). None, or the list fails: the step ends, outcome `skipped`. Categories are listed in catalog order, package after package (one package today), labels only | skill-categories K1, K3, K11 |
| R6 | The screen | Title "Your research interests"; question "Which areas are relevant to your research?"; subtitle "<app name> turns on the skills of the areas you select. You can change this anytime in Settings → Skills." (app name from `app-name.ts`: "MolAgent"). One panel: a **Select all** checkbox (checked when all are, unchecked when none, mixed otherwise) with "<n> selected" on the right, a divider, then one native checkbox per category. Initial ticks: each category's `default`, except for a package where a category that is not `always` is already off: there each category's current state (skill-categories K22). No counts, no "No skills yet", no free text, no consent | PM; D36, D37 |
| R7 | Buttons | Continue only (no Back, no Skip). Continue sends one `setSkillCategories(source, {id: ticked, …})` per package, naming every non-`always` category; the button reads "Saving…" and is disabled until the answers arrive; the step then ends whatever they say | PM |
| R8 | Outcome | `saved` (every request answered `ok`) with the ticked labels; `save_failed` (a rejection or `{ok:false}`); `unavailable` (R4); `skipped` (R2, R5). Nothing ticked is a valid `saved` with no labels, without a warning | Summary row R9 |
| R9 | The summary (Scientist) | Labels: "Kind" → "Connection", "Model provider" → "Model providers", the pack row → "MolAgent science tools" (the persona's `packLabel`). Row "Kind of work" removed. Row "Skill categories": `saved` → the ticked labels joined with ", ", or "None (<always labels> only)" ("None (Core only)") when none; `skipped` → "All. Change them in Settings → Skills"; `save_failed` → "Not saved. Set them in Settings → Skills" (warning tone); `unavailable` → no row. Row "Machine setup": the catalog's `setup` text when the step read one (`saved`, `save_failed`), else no row. Button "Start using <app name>" ("Start using MolAgent"; "Coding" keeps "Start using Pi Studio"). Daemon, Version, prerequisites, the outdated-daemon warning and Retry unchanged | PM; skill-categories K13 |
| R10 | Connection lost | During the wait: as S9, the wait goes on. During saving: a rejected request is `save_failed` | Today's behaviour |
| R11 | Workspace screen | Heading "Choose your workspace" (radio group label "Your workspace"); the cards of § 4 with a small icon above each title (`</>` for Coding, an atom for MolAgent). Back, Continue, the default and what each choice applies unchanged | PM; D36 |
| R12 | Removed | The temporary-agent run and its dialogs (S5–S7, S9's agent part), `ScienceOutcome`, `ScienceStep.tsx`, `science-step.ts`, `science-work-store.ts`, `science-agents.ts`, `science-leftovers.ts`, `use-science-leftovers.ts` and the session list's filter of the `pi-studio.purpose` label; no cleanup of leftovers made by older builds (no compatibility code, 2026-11-22) | D35 |

## Data & persistence touchpoints

- `settings.json`: `onboarding` (O1) and `appName` (N1, D34: the only persona-derived value stored; the
  persona itself lives in page memory, D14).
- `daemons.json`: entries added by the onboarding are ordinary entries; an unconnected attempt is removed
  (O5). `lastUsedId` is written by `onboarding_select` through `Storage::switch`.
- The daemon: `config.json`'s pack selection and `viewer-settings.json` change only through the existing RPCs
  (D11).
- Bundled files: the welcome images (O16).

## Error handling & edge cases

| Condition | Behavior | Decision |
|-----------|----------|----------|
| Wrong address, link, host, password | The form's or the transport's own message; Retry / "Choose another" | D21, P10 |
| A taken name | The form's message | P10 |
| A welcome image missing | Headline and text shown, the image box kept | D4 |
| SSH host key unknown | The existing native "Trust this SSH host key?" dialog; a refusal is a failure of the step | P4 |
| SSH host `unsupported{system}` | Failure with the system named; only "Choose another" | D21 |
| No network here, "This machine" | The download fails (`download_failed`) or stalls 60 s; Retry | D21, O11 |
| A slow download that keeps moving | No way back but quitting (accepted at the readout) | D27 |
| Quit before a connection | Next start: the attempt entry removed, onboarding from the first screen | D16, O5 |
| Quit between `open` and the persona's requests | The "Scientist" choice is lost | D14, D16 |
| Quit or a dropped connection while the pack installs | The daemon finishes; Settings → Extensions shows the result | P15 |
| An existing install whose daemon is unreachable | Ends into the workbench and the Daemons dialog; done | D26 |
| An existing install whose current local daemon is stopped and `autoStartLocalDaemon` is off | Same as unreachable: today's behaviour, the Daemons dialog | D26 |
| A daemon at an address or link older than the app's minimum | Connects; the outdated toast and a summary line; "Scientist" fails with "unknown pack" | C1 |
| A daemon with `science` already selected or the viewer already on | The requests change nothing; the summary shows the current state | D11 |
| A daemon without `providerAuth` | The provider step is skipped | P5 |
| A daemon whose pack RPC answers `unknown_message_type` (the dev daemon) | The pack's failure, with the reason | — |
| The Daemons menu during the onboarding | Disabled | O7 |
| A second launch | Focuses the running window, as today | — |
| Windows | "This machine" disabled with its reason; an existing install on Windows has a non-local current entry or falls into D26 | P8 |
| `settings.json` cannot be written at start | The onboarding shows from memory; it may show again next launch | O1 |
| `settings.json` reset (damaged) | Reclassified (O2): usually `"existing"` because `daemon-state/` remains | O2 |
| Scripted run | No onboarding unless `--onboarding` | O13 |
| Rollback to an older build | `onboarding` kept as an unknown key; the old build behaves as before | — |

## Dependencies on other specs

- [extension-packs-settings.md](extension-packs-settings.md) — the `science` slug, the set response's report,
  the Settings → Extensions category the toast opens.
- [molecule-viewer-default.md](molecule-viewer-default.md) — what "turned on" changes.
- [desktop-daemon-registry.md](desktop-daemon-registry.md) — `Storage::switch`, `boot`, `settings.json`, the
  native Daemons menu, `PAGE_COMMANDS`.
- [desktop-relay-ssh.md](desktop-relay-ssh.md), [desktop-ssh-daemon-install.md](desktop-ssh-daemon-install.md) —
  SSH transport errors, host keys, `daemon.remote.*` and their states.
- [single-binary-daemon.md](single-binary-daemon.md) — the pin, `ensure_binary`, the launch probe.
- [provider-auth-ui.md](provider-auth-ui.md) — `ModelProvidersPanel`, `LoginDialog`.
- [desktop-usage-data.md](desktop-usage-data.md) — the scripted-run notion reused by O13; nothing new is sent.
- [../architecture/workbench-host-adapter.md](../architecture/workbench-host-adapter.md) — the `onboarding`
  member; amended when built.

## Acceptance criteria

Unit and integration (`cargo xtask ci`, `npm test`):

- [x] O2's classification for each fact alone and for none; a stored stage is never reclassified; an
  unreadable value is treated as absent.
- [x] O5: an `attempt` naming an existing non-local entry is removed at start while the stage is not `"done"`;
  never "This machine"; not after `"done"`.
- [x] `onboarding_select` switches without a reload, answers the new entry's keys, and is refused with
  `done`, `not_found` and `busy` in those states. `settings.set` refuses `onboarding`.
- [x] O13/O14: the effective stage for scripted runs with and without `--onboarding`, with each stored stage.
- [x] O3: with stage `"new"` no `daemon.local.refresh` is queued at launch (no download is attempted).
- [x] The workbench renders the onboarding instead of the shell when the host's stage is not `"done"`, and
  the shell with no onboarding member (browser host) (D1).
- [x] The pack-state mapping of the summary for each response shape (in flight, installed, autoSync off,
  `ok:false`, report failure, timeout).
- [x] The provider-step skip rule (P5) over `configured` values `true`, `false`, `"unknown"` and no
  `providerAuth`.
- [x] O16: a test fails when an onboarding image exceeds 400 KiB or the total exceeds 2 MiB.

Live (desktop app, Linux; macOS and Windows as available; WebDriver by `data-onboarding-step`):

- [x] A new folder: the onboarding fills the window; no download and no connection until a daemon is chosen
  (D17, P3). Seen on Linux 2026-11-30 with a plain launch (no flags): `stage: "new"`, local daemon state
  `checking` through the welcome and persona screens.
- [x] Five welcome screens; "Skip intro" goes to the persona; no video element (D2, D6, D23, D24) (Linux, 2026-11-30).
- [ ] Each of the four choices ends connected without the Daemons dialog: this machine; an SSH host with no
  daemon (installed); an address; a pairing link (D3, P4, P10). Linux 2026-11-30: this machine (a local
  0.0.137 binary named by `--daemon-pin`), address and pairing link (through a local relay) connected; **SSH
  not run** (the image has no sshd).
- [ ] A failing choice of each kind shows the reason with Retry and "Choose another"; "Choose another" is
  absent during the wait; afterwards the Daemons list holds no entry of the attempt (D21, D27, O11). Linux
  2026-11-30: a refused address and a failed download of this machine show the reason with both buttons;
  "Choose another" removes the entry and clears `attempt`; **not seen:** the wait (both failures came within
  a second; 15 s limit), SSH and pairing-link failures.
- [ ] "Scientist": the daemon's selection gains `science`, the molecule viewer is on, the onboarding did not
  wait for the install; against a daemon that cannot reach the repository the viewer is still on and the
  summary offers Retry (D11, D13, P6, P7). "Coding": no request changes packs or viewer settings (D10).
  Linux 2026-11-30: "Scientist" on this machine, an address, a pairing link and an existing folder: `science`
  in `config.json`, viewer on, summary "Installed"; "Coding": no `config.json` or `viewer-settings.json` on the
  daemon. **Not run:** the failing install with Retry.
- [ ] The provider step appears without a credential and can be skipped; it is absent with one (D5, P5).
  Linux 2026-11-30: appears and "Skip" works; **absent-with-credential not run.**
- [x] Quit before connecting: the next launch shows the first screen and the list has no attempt entry;
  quit after: no onboarding (D16, O5) (Linux, 2026-11-30).
- [x] An existing folder from before the feature: welcome and persona once, no daemon step, connected to
  its daemon; with that daemon unreachable: the workbench and the Daemons dialog, and no onboarding at the
  next launch (D15, D20, D26) (Linux, 2026-11-30, a direct entry; the persona was applied when the daemon
  connected later and the toast's "Open Settings" opened Settings → Extensions).
- [ ] Windows: "This machine" disabled with its reason (P8).
- [ ] The release's `update-check` and the platform checks pass unchanged (O13).
- [ ] Help → "Show the Welcome Tour" on Linux, Windows and macOS shows the five screens over a connected
  workbench; the connection stays open (D18, O8, P17).
- [ ] Nothing about the onboarding is sent as usage data (D25).
- [ ] Docs: `desktop/AGENTS.md`, `desktop/docs/architecture.md`, `desktop/docs/control-protocol.md` (the
  `--onboarding` flag, the `onboarding` part), `packages/workbench/AGENTS.md`/`README.md`,
  `swe/architecture/workbench-host-adapter.md`, the desktop pages of `fern/`.

Addition 2026-12-06 (S1–S9, N1–N5):

- [x] Unit (2026-12-06): the reducer enters `science` only under S2 and leaves it only on its outcome; no Skip, Back
  or Continue during the wait (S3); the summary rows for each outcome (S8); the leftover-agent decision
  (S7); the session list hides labelled agents; the app-name setting's parse, refusal in `settings.set`
  and command (N1); the window title at launch from the setting (N3).
- [x] Live, Linux (2026-12-06, `platform-checks.md` O-L8, O-L11): "Scientist" on a new folder with a daemon that
  can install pi-molagent: molagent's questions show in the step, answering writes `profile` to the daemon's
  `molagent.json`, the temporary agent is gone; the summary's rows read as S8; the toolbar and the window
  title read "MolAgent" and still do after a relaunch. **Not seen:** the wait for the install on screen (the
  install finished during the provider step), the sidebar's filter live (unit-tested only), the name after a
  daemon switch.
- [x] Live (2026-12-06, O-L9, O-L10, O-L11): Esc twice on a question writes nothing and the summary says "Not
  chosen" (S6); a killed app leaves an agent that the next launch's connection deletes (S7); "Coding" shows no
  science step and the title stays "Pi Studio". **Not seen:** an install failure skipping the step (S4,
  unit-tested only).

Addition 2026-12-15 (R1–R12):

- [x] Unit (2026-12-15): the reducer enters `interests` only under R2 and leaves it only on its outcome; no buttons during the
  wait (R3); `unavailable` on a failed install (R4), `skipped` without categories (R5); Select all's three states,
  the count and the initial ticks (R6); the requests Continue builds (R7); the summary rows and button for each
  outcome and for "Coding" (R9).
- [~] Live (2026-12-15, **browser harness with a stand-in host, not the desktop app**; `desktop/docs/platform-checks.md`
  O-L12 to O-L14, `packages/server/docs/skill-categories-live-results.md`). Seen: "Scientist": the eight checkboxes
  (Core is not listed; the PM's "nine categories" counts Core) with Molecular dynamics and Quantum chemistry and DFT
  ticked, Select all mixed; Continue with Quantum unticked writes `!packs/quantum-chemistry/**` and the six other off
  categories' rules, nothing else; the summary reads as R9 and "Start using MolAgent"; "Coding" summary unchanged but
  for the two renamed rows; keyboard: Tab order, Space on Select all. **Not seen:** the real desktop app (Rust
  commands, native menu, WebView), the wait on screen (the pack was already installed), nothing ticked →
  "None (Core only)", a daemon without `skillCategories` or a pack without a catalog → no step and "All. Change them
  in Settings → Skills", a new chat without the Gaussian skills, no agent created.
- [x] The workspace screen shows R11's heading, cards and icons (seen 2026-12-15 in the same harness).

## TODO(verify)

- [ ] C1 — confirm with the owner that direct and relay daemons older than the minimum keep connecting with
  a toast (today's behaviour), rather than being refused. Built that way (the summary repeats the warning).
- [x] Whether `Storage::switch` can run while `awaiting_boot` is false and no transport is open without other
  side effects on the transport bridge or the SSH session (`reset_remote()`), for O4. Seen on Linux 2026-11-30:
  `onboarding_select` after a failed "This machine" and after "Choose another" connected an address with no
  reload and no `busy`.
- [x] Whether the transport layer reports address and relay failures with codes the page can show (direct:
  `auth_failed`, refused, timeout), or only as a reconnecting connection — decides how much of O11 is new code.
  Built as: the connection store's `error` is a message without a code; the daemon step maps it (refused,
  unreachable, `auth_failed`, `certificate_rejected`, `host_not_allowed`; anything else shown as written).
  Seen live: "Cannot connect to 127.0.0.1:6999: connection refused…".
- [x] Addition 2026-12-15: whether the pack request's answer always names the identities of the persona's packs once
  installed: yes, both the set and the list answers carry `packs[].packages[].identity` (s196/t001, unit-tested;
  the live harness run read them).
- [ ] pi-molagent's repository is public before the release that carries this feature (D9) — owner. It was
  readable from the development machine and installed in the live check (2026-11-30).
