# Feature — Extension packs: `science`, uninstall on deselect, Settings → Extensions

> **Status: built 2026-11-30 (sprints 159–163).** From the grill
> [../grills/desktop-onboarding.md](../grills/desktop-onboarding.md) (confirmed by the owner on 2026-11-30):
> D8, D9, D11, D14, D22 and P11–P15 there. E1–E12 are proposed in this document.
> **Compatibility is not a concern** (owner, 2026-11-22): the pack is renamed with no alias.

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [preinstalled-extensions.md](preinstalled-extensions.md) (catalog, planner, executor, state
> file; amended here), [skills-manager.md](skills-manager.md) (the Settings panel pattern, `skills_changed`),
> [provider-auth-ui.md](provider-auth-ui.md) (the Settings category registry)
> Consumed by: [desktop-onboarding.md](desktop-onboarding.md) ("Scientist" selects `science`)
> Replaces: Phase A of [extensions-manager.md](extensions-manager.md) (its Phase B was already superseded)

## Purpose

The onboarding's "Scientist" persona selects a `science` pack that does not exist yet: the daemon's only
optional pack is `molagent`. Deselecting a pack today uninstalls nothing, so a switch saying "off" would
leave the tools loading. And no client but the CLI can see or change packs: a failed install after the
onboarding would be invisible.

This feature renames `molagent` to `science`, makes an explicit deselection uninstall what the daemon
installed for that pack (settling the open decision of `preinstalled-extensions.md`), lets clients see every
pack and follow a sync, and adds a Settings → Extensions panel in the workbench, for the desktop app and the
browser client alike.

Out of scope: installing arbitrary packages (Settings → Skills and the CLI do that); changing `autoSync` from
a client; pack contents other than pi-molagent (more can be added to `science` later, D8).

## Decisions

### From the grill

| # | Decision |
|---|----------|
| D8 | `molagent` is renamed `science`; still one package, pi-molagent |
| D9 | pi-molagent's repository is public before the release; no special case for a private source |
| D11 | Selecting a pack adds; the onboarding never deselects |
| D14 | Settings → Extensions lists the connected daemon's packs, each with a switch and its install state |
| D22 | Switching a pack off deselects it and uninstalls its packages from the daemon's Pi |
| P11 | The app's minimum daemon version rises to the release with these changes (see C1 in [desktop-onboarding.md](desktop-onboarding.md) for direct and relay daemons) |
| P12 | Daemon changes first, then the desktop release; no feature flag |
| P13 | With automatic install off, a selected pack is not installed, and the panel says why |
| P14 | Only packages the pack installed are removed; one the person installed or changed is left and named; `core` has no switch; running agents keep their tools until restarted, and the panel says so |
| P15 | A quit or a dropped connection during an install does not stop it; the panel shows the result |

### Proposed here

| # | Point | Decision | Why |
|---|-------|----------|-----|
| E1 | The renamed pack | Slug `science`, title "Science", description "Scientific tools: pi-molagent (molecular simulation skills: OPLS-AA, LAMMPS, Gaussian)". The entry (`git:github.com/avatsaev/pi-molagent`, `addedIn` 0.0.130) is unchanged; the "private repository" comment goes | D8. Identity unchanged, so `extensions-state.json`'s `offered` record of an existing install still matches |
| E2 | Which packs the list answers | `packs` lists **every** catalog pack, `core` first, selected or not. Clients read `selected` to know which are on | The panel needs the packs it can switch on. Today `describe()` lists only `core` and selected ones |
| E3 | Status of an unselected pack's entries | `not_selected` when the identity is absent from Pi's `settings.json`; `left_installed` when it is present (installed by hand, left by a removal that failed or that automatic install off prevented, or kept per P14) | The panel must say "off, but still installed" (P13, P14). `status` is a plain string on the wire |
| E4 | When removal runs (D22) | Only in an `extension_packs_set_request` whose `packs` drops a pack that was selected, and only when `autoSync` is on. Never at bootstrap, never on a manual sync, never for `core` | The candidate resolution of `preinstalled-extensions.md`; one explicit act removes |
| E5 | What removal removes (P14) | For each entry of a dropped pack: status `installed` (offered and `settings.json` still byte-matches `installedSpec`) → `pi remove <installedSpec>`. `user_modified` → left, named in the report as kept. `user_removed`, `pending`, `failed` → nothing to remove. Afterwards the `offered` and `failures` records of every dropped entry are deleted, except after a failed remove, which keeps `offered` | Deleting `offered` makes a later re-selection install again instead of reading `user_removed`. A failed remove keeps the record so the panel shows `left_installed` and the next drop-and-reselect is consistent |
| E6 | Order and limits | In one set request: removals first, then installs, sequentially under the existing mutex; each `pi remove` has the install limit (180 s) and the same spawn environment (`piSpawnEnv`) | One lane, one limit, one environment |
| E7 | The report | `report` gains `removed?: string[]` (sources, redacted) and `kept?: { identity, source, pack }[]`; a failure gains `action?: "install" \| "remove"`; a failed remove's `reason` is `remove_failed`, `timeout` or `spawn_failed` | Append-only optional fields; the panel and CLI print them |
| E8 | Following a sync from other clients and after a reconnect (P15) | The list and set responses gain `syncInProgress: boolean` (the mutex is held). A new broadcast `extension_packs_changed { reason: "selection" \| "sync" }` goes to every active session after a selection is persisted and after every sync ends (any trigger, bootstrap included) | Today nothing is pushed and a set request answers only at the end; a panel opened elsewhere, or after the requester's connection dropped, could not tell "installing" from "pending". The `skills_changed` pattern |
| E9 | The panel's category | `extensions`, label "Extensions", after Skills, `available: caps.extensionPacks` (`SettingsCategoryCapabilities` gains `extensionPacks`) | The Skills precedent; a daemon without the flag shows no category |
| E10 | Adding and removing a pack | Add pack: `setExtensionPacks([...selected, id])`. Remove pack… (the pack's `⋯` menu): a confirm ("Remove the <title> pack? Pi Studio uninstalls the packages it installed from it. Agents already running keep them until they restart."), then `setExtensionPacks(selected − id)`. One pack operation at a time in the panel; the pack shows "Adding…" or "Removing…" until the answer and the controls are disabled; the answer replaces the panel's data | D14, D22, P14; set requests answer only at the end |
| E11 | Retry and manual sync | An "Install missing (N)" button (`syncExtensionPacks`) installs pending and failed entries of added packs, also when automatic install is off (a manual sync is not gated today) | P13 says why it was not installed; this is how to install anyway |
| E12 | Minimum daemon version (P11, P12) | In the same pull request: the committed version floor is raised with `npm run version:set` to the release that carries this feature, `MIN_CLI_VERSION` (`desktop/crates/shell/src/cli_answers.rs`) is set to that version, and the `page.rs` test that asserts it changes. The desktop release's pin step then waits for that daemon | The release rules: a floor raised with `MIN_CLI_VERSION` |

## Public contract

### 1. Catalog (`packages/server/src/extensions/curated-packs.ts`)

| Slug | Title | Entries |
|------|-------|---------|
| `core` | Baseline | unchanged (3) |
| `science` | Science | `git:github.com/avatsaev/pi-molagent` (`addedIn` 0.0.130) |

`molagent` is gone: a `config.json` or `PI_STUDIO_EXTENSION_PACKS` naming it is an unknown slug (warned and
ignored at sync, refused by the set request), as for any unknown slug.

### 2. Wire (`packages/protocol/src/messages.ts`, append-only)

| Message | Change |
|---------|--------|
| `extension_packs_list_response` | `packs` holds every catalog pack (E2); entry `status` may be `not_selected` or `left_installed` (E3); new `syncInProgress: boolean` (E8) |
| `extension_packs_set_response` | as the list response; `report` gains `removed?`, `kept?`, failure `action?` (E7) |
| `extension_packs_changed` (new broadcast, real `sessionMessageSchema` member) | `{ type: "extension_packs_changed", reason: string }`; `reason` is `"selection"`, `"sync"` or `"update"` (§ Update) |
| `extensions_update_request` / `extensions_update_response` (§ Update) | `{}` → list-response fields plus `ok`, `error?` |

SDK (`packages/client`): `onExtensionPacksChanged(handler): () => void`, `updateExtensions()`
(`EXTENSIONS_UPDATE_TIMEOUT_MS`, 15 minutes). Existing methods unchanged (`setExtensionPacks` and
`syncExtensionPacks` keep the 15-minute limit).

### 3. Statuses and the panel's words

| Status | Label | Meaning |
|--------|-------|---------|
| `installed` | Installed | installed by Pi Studio, unchanged |
| `pending` | Not installed yet | selected, not installed (automatic install off, or not synced yet) |
| `failed` | Failed | the last install failed; expandable: reason, message, attempts, when |
| `user_removed` | Removed by you | installed by Pi Studio, removed by hand |
| `user_modified` | Changed by you | present, but not as Pi Studio installed it (an entry whose only filter is `skills`, same source, reads `installed`: skill-categories K8, 2026-12-15) |
| `deprecated` | Deprecated | listed for information |
| `not_selected` | Off | pack off, package absent |
| `left_installed` | Still installed | pack off, package present |
| any other string | verbatim | a newer daemon |

### 4. The panel (`packages/workbench/src/features/extensions/`)

Layout (§ Panel layout below): a header, then the Recommended packs card, then Your packages.

- Header: "Pi packages on this daemon. Changes apply to new agent sessions." (P14) and Update all
  (§ Update). When `autoSync` is false: "Automatic installs are off on this daemon: adding or removing a
  pack does not install or uninstall its packages. Use Install missing to install them."
- While `syncInProgress` (from a list or a broadcast) and no request of this panel is in flight: "An
  install or update is running on this daemon" and the controls disabled; the panel re-lists on the next
  `extension_packs_changed`.
- Recommended packs: beside the label the last sync (when and its outcome) and "Install missing (N)"
  (E11, `syncExtensionPacks`), shown only when an added pack has entries `pending` or `failed`. One
  group per pack in answer order: a header that opens and closes it (open by itself when something in it
  is missing), title and summary ("… · 2 of 3 installed", or "… · 1 package" when not added), and on the
  right "Always included" (`core`), **Add pack**, or a `⋯` menu with **Remove pack…** (confirms first).
  Rows: an installed package is the same row as in Your packages; an entry Pi lacks shows its reason
  ("Not installed", "Install failed · Details" opening `lastError`, or the § 3 label).
- A request that worked shows a toast (its removed/kept/installed lines, else "Pack added.", "Pack
  removed.", "Nothing was missing.", "Pi packages updated."); a failure stays inline at its pack, or under
  the header for Install missing and Update all, until dismissed or the next request.
- Data: a TanStack query over `listExtensionPacks()`, invalidated on `extension_packs_changed` for the
  connection's lifetime; set and sync answers replace the cached data (the Skills pattern).
- Presentation logic (status → label/tone, report → lines, the layout) in pure modules with tests.

### Update

Sync installs what a pack is missing; it never updates what is installed, and Settings → Skills →
Update all no longer runs `pi update --extensions` (swe/features/skills-manager.md § Update all). So
the Extensions panel has its own **Update all**:

- A confirm: "Update every unpinned Pi package on this daemon, including packages installed outside
  these packs? This can take several minutes. Agents already running keep the old versions until they
  restart." Then `updateExtensions()`; the button shows busy and the status bar "Updating every Pi
  package… This can take several minutes"; one operation at a time with Add/Remove pack and Install
  missing.
- The daemon runs `pi update --extensions` (600 s), queued behind any sync on the service mutex (so
  `syncInProgress` is true while it waits or runs) and then on the daemon-wide Pi packages lock, which
  the Skills panel's install, remove and Update all also take. Not gated by `autoSync`.
- The answer: list fields plus `ok`/`error?` (the reason, stderr tail redacted); the panel shows "Pi
  packages updated." as a toast or the error inline. Afterwards the daemon broadcasts `extension_packs_changed("update")`
  and `skills_changed("external")` (an update can change the skills a package brings).
- The scope is every unpinned Pi package on the daemon host, not only the packs': that is what
  `pi update --extensions` does, and the confirm says so.

### Panel layout

Every Pi package on the daemon host appears exactly once: under the first added pack that lists it
(`core` is always added), else in **Your packages**. A pack not added lists its entries by name only,
with no controls. Both cards use one row: the short name (`npm:@scope/name@1.2` → `name`, a git
repository or folder → its last segment; the full source as a tooltip), a muted detail line (kind,
scope or location, `pinned <version>`, what Pi loads from it or "off: Pi loads nothing from it"), an
on/off switch and a `⋯` menu (Copy source, Uninstall…). A switch only ever loads or unloads; adding,
removing and installing are buttons and menu items.

### Your packages

The second card lists the installed packages no added pack lists, and is where the person installs a
package of their own. Settings → Skills only points here (swe/features/skills-manager.md). No catalog:
the person types one source.

- Install field: `npm:<name>[@version]`, `git:<repo>[@ref]`, an `https://`/`ssh://`/`git://` URL, or an
  absolute or `~/` path on the daemon's machine; a pasted `pi install <source>` (with or without `$`)
  works too. `parsePiPackageSource` (`@av-pi-studio/protocol`) gives a live hint; it refuses `-l`, other
  options, extra words and relative paths, and for a bare name or `git@host:repo` offers "Use npm:…" /
  "Use git:…". Install confirms first (a package's extensions run as code on the daemon's machine), then
  sends `pi_packages_install_request`; the daemon parses the text again and runs `pi install` (no
  `-l`: global scope) and writes nothing else, so the package loads everything it ships.
- Off writes the entry in object form with `extensions`, `skills`, `prompts` and `themes` all `[]` (Pi
  has no disabled flag); the entry's previous filters are kept in `$PI_STUDIO_HOME/package-filters.json`
  first and put back when it is switched on. An off pack package reads `user_modified` to the planner,
  so removing its pack keeps it. The switch works the same on a pack's rows.
- Uninstall (any row's `⋯` menu) confirms, naming what it loads and that the next sync does not
  reinstall a pack package, then `pi_packages_remove_request` runs `pi remove`.
- One change at a time; each goes through the daemon's queue and the shared Pi packages lock, so it
  waits for a sync or update in progress (SDK limit 15 min). The answer replaces the list. Success is a
  toast ("Installed pi-deltabox. New agent sessions load it.", "Uninstalled pkg.", "pkg switched off.
  New agent sessions pick it up."); a failure stays under its row, or under the field when the package
  is not listed, with pi's output behind "Show details".
- Not built: switches for single extensions inside a package.

### 5. CLI (`packages/cli/src/extensions-commands.ts`)

`extensions list` prints unselected packs marked "(off)" with their entries' statuses; `select` and the
report printer show removed and kept lines. Exit codes unchanged (a failed remove is a failure).

## Behavior & algorithms

```
set(packs):                                        // extension_packs_set_request with packs
    validate as today (array of known slugs, config readable)
    dropped = previously selected − packs − {core}
    persist selection; broadcast extension_packs_changed("selection")
    sync("selection", dropped)

sync(trigger, dropped = {}):                       // under the existing mutex; syncInProgress while held
    if trigger in {bootstrap, selection} and not autoSync: report noop; broadcast("sync"); return
    plan = planSync(core + selected)                // installs, as today
    removals = []
    if trigger == selection:
        for entry in entries(dropped):
            status = statusAgainstSettings(entry)   // planner rules
            if status == installed:    removals += remove(entry.offered.installedSpec)
            if status == user_modified: report.kept += entry
    for r in removals: run `pi remove <spec>` (180 s, piSpawnEnv)
        ok   → delete offered[identity], failures[identity]; report.removed += redacted source
        fail → keep offered; report.failures += {action: remove, reason}
    for entry in entries(dropped) whose status is not installed: delete offered[identity], failures[identity]
    run installs as today
    record lastSync; broadcast extension_packs_changed("sync"); answer describe() + report

describe():
    for every catalog pack:
        selected (or core) → planner statuses, as today
        else → not_selected | left_installed by presence of the identity in settings.json
    syncInProgress = mutex held
```

## Data & persistence touchpoints

- `config.json`: `daemon.extensions.packs` may now hold `science`; an existing `molagent` value becomes an
  unknown slug (no rewrite, no alias).
- `extensions-state.json`: unchanged shape; `offered`/`failures` records are deleted for dropped entries (E5).
- Pi's `settings.json` and package folders: changed only by spawned `pi remove`/`pi install`.

## Error handling & edge cases

| Condition | Behavior |
|-----------|----------|
| `pi remove` fails or times out | Failure in the report with `action: remove`; `offered` kept; the entry shows `left_installed` |
| The person changed the package by hand | Not removed; named under kept (P14) |
| Automatic install off and a pack dropped | Selection persisted, nothing removed; entries show `left_installed`; the panel's header explains (P13) |
| Automatic install off and a pack selected | Selection persisted, entries `pending`; "Sync now" installs (E11) |
| A selection change while a sync or update runs | The request waits for the mutex; the panel shows "An install or update is running" |
| Update all on a daemon without `extensions_update_request` | The request fails with the router's `unknown_message_type`; the panel shows it inline |
| The requester's connection drops during a set | The daemon finishes; other sessions get the broadcast; the panel re-lists on reconnect (P15) |
| `molagent` in `config.json` | Unknown slug: warned at sync, refused by set; the panel lists `science` off |
| An existing install that had `molagent` selected | After the update the selection holds an unknown slug and `science` is off; pi-molagent stays installed and shows `left_installed`; switching `science` on reads the `offered` record (same identity) and shows it `installed` without reinstalling |
| A newer daemon's unknown status | Shown verbatim |
| The dev daemon (family not registered, flag advertised) | The panel shows the error state, as Skills does there |
| Relay connection | Nothing transport-specific |

## Dependencies on other specs

- [preinstalled-extensions.md](preinstalled-extensions.md) — its "Open decision — what deselecting an
  optional pack means" is settled by E4/E5; its acceptance criterion "no removals on deselect" is replaced.
- [skills-manager.md](skills-manager.md) — panel and broadcast patterns.
- [desktop-onboarding.md](desktop-onboarding.md) — the consumer of `science` and of the report.

## Acceptance criteria

- [x] The catalog holds `core` and `science`; `molagent` is refused as an unknown pack; catalog invariants
  and their tests pass with the new slug.
- [x] The list answers every catalog pack; an unselected pack's entries read `not_selected` or
  `left_installed` by presence in `settings.json`.
- [x] Dropping `science` with automatic install on removes pi-molagent when Pi Studio installed it unchanged,
  deletes its `offered` record, and reports it under `removed`; a hand-changed entry is kept and reported;
  a failed `pi remove` is reported with `action: remove` and leaves `left_installed`.
- [x] Re-selecting after a removal installs again.
- [x] Dropping with automatic install off removes nothing; selecting persists and leaves `pending`; a manual
  sync installs.
- [x] Bootstrap and manual syncs never remove; `core` is never removed.
- [x] `syncInProgress` is true in a list answered while a sync runs; `extension_packs_changed` reaches every
  active session after a selection change and after each sync, over direct and relay connections.
- [x] Settings → Extensions: lists packs with their states, `core` without a switch, on installs, off asks
  and removes, in-flight state lasts minutes without a timeout, failures expand, the footnote shows; absent
  on a daemon without `extensionPacks`.
- [x] CLI `extensions list` shows off packs; `select` prints removed and kept lines.
- [x] `MIN_CLI_VERSION` equals the raised floor (0.0.137, sprint 163/t001). Still to check at release: the
  desktop release pins a daemon at or above it (E12; the pin step waits for one).
- [x] Live once against `npm start` with network (2026-11-30, scratch home): `science` on installed pi-molagent
  in 1.9 s; off removed it; a CLI drop showed in the open panel; over a relay the change reached the client.
- [ ] Docs: `packages/server/AGENTS.md`, `packages/protocol/AGENTS.md`, `packages/client/AGENTS.md`,
  `packages/workbench/AGENTS.md`, `packages/cli/README.md`, root `AGENTS.md` § Protocol overview,
  `preinstalled-extensions.md` (the settled decision), `fern/` configuration pages that name packs.

## TODO(verify)

- [x] `pi remove <installedSpec>` for a git source: exit code when the package is already absent, and
  whether it accepts the exact spec `pi install` was given. Exit 1 with "No matching package found" for an
  absent package (handled by re-reading `settings.json`); the exact installed spec was removed in the live check.
- [ ] Whether `ResourceService`'s `skills_changed` should also fire after a pack removal (Settings → Skills
  lists package skills); if so the extensions service needs a hook to it.
- [ ] pi-molagent's repository is public before the release (D9) — owner.
