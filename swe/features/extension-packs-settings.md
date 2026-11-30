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
| E10 | Switching a pack | On: `setExtensionPacks([...selected, id])`. Off: a confirm ("Turn off <title>? Its packages that Pi Studio installed are removed from this daemon. Agents already running keep them until they restart."), then `setExtensionPacks(selected − id)`. One pack operation at a time in the panel; the switch is disabled and the pack shows "Installing…" or "Removing…" with "This can take several minutes" until the answer; the answer replaces the panel's data | D14, D22, P14; set requests answer only at the end |
| E11 | Retry and manual sync | A "Sync now" button (`syncExtensionPacks`) installs pending and failed entries of selected packs, also when automatic install is off (a manual sync is not gated today) | P13 says why it was not installed; this is how to install anyway |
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
| `extension_packs_changed` (new broadcast, real `sessionMessageSchema` member) | `{ type: "extension_packs_changed", reason: string }`; `reason` is `"selection"` or `"sync"` today |

SDK (`packages/client`): `onExtensionPacksChanged(handler): () => void`. Existing methods unchanged
(`setExtensionPacks` and `syncExtensionPacks` keep the 15-minute limit).

### 3. Statuses and the panel's words

| Status | Label | Meaning |
|--------|-------|---------|
| `installed` | Installed | installed by Pi Studio, unchanged |
| `pending` | Not installed yet | selected, not installed (automatic install off, or not synced yet) |
| `failed` | Failed | the last install failed; expandable: reason, message, attempts, when |
| `user_removed` | Removed by you | installed by Pi Studio, removed by hand |
| `user_modified` | Changed by you | present, but not as Pi Studio installed it |
| `deprecated` | Deprecated | listed for information |
| `not_selected` | Off | pack off, package absent |
| `left_installed` | Still installed | pack off, package present |
| any other string | verbatim | a newer daemon |

### 4. The panel (`packages/workbench/src/features/extensions/`)

- Header: when `autoSync` is false, "Automatic installs are off on this daemon: switching a pack does not
  install or remove its packages. Use Sync now to install." Last sync: when and its outcome.
- One section per pack in answer order: title, description, a switch (none for `core`: "Always on"), then
  one row per entry: source, status label, `lastError` expandable for `failed`.
- While `syncInProgress` (from a list or a broadcast) and no request of this panel is in flight: "A sync is
  running on this daemon" and the switches disabled; the panel re-lists on the next `extension_packs_changed`.
- After a set answer: removed and kept lines (E7), failures inline per entry.
- Footer: "Sync now" (E11); "Changes apply to newly started agent sessions." (P14).
- Data: a TanStack query over `listExtensionPacks()`, invalidated on `extension_packs_changed` for the
  connection's lifetime; set and sync answers replace the cached data (the Skills pattern).
- Presentation logic (status → label/tone, report → lines) in a pure module with tests.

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
| A selection change while a sync runs | The request waits for the mutex; the panel shows "A sync is running" |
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
