# Feature — Model favourites and a cycle shortcut

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [composer-ui.md](composer-ui.md), [agent-sessions.md](agent-sessions.md)
> Status: built 2026-12-08 (browser-checked on Chromium against a mock daemon patched to offer four models from three providers; Firefox, the desktop webview, macOS Option, drag and the `F` key not run).

## Purpose

Switching between the two or three models a person uses means opening `ModelMenu`, searching and
picking every time. Favourites let a person star models, see them first, reorder them, and cycle with
the keyboard. Per device, client-only: no protocol or daemon change.

## Public contract

| Piece | Contract |
|---|---|
| Identity | `{ provider, modelId }`; key string `provider/modelId` (provider = the row's `group`, as `setModel` takes it) |
| Storage | `host.storage` key `pi-studio-model-favourites`: `{ version: 1, favourites: Array<{provider, modelId}> }`, ordered |
| Menu (A) | Each `ModelMenu` row has a star toggle at the right. Starred models form a `Favourites` section above the provider groups, in stored order. The current model keeps its checkmark wherever it is. |
| Settings (C) | New category **Models** in `settings-categories.ts`: ordered list of favourites, drag handle to reorder, × to remove, `+ Add a model` opens the model picker. Up/Down buttons (or Alt+↑/↓ on a focused row) reorder by keyboard. |
| Shortcuts | `Alt+]` next favourite, `Alt+[` previous; matched on `event.code` (`BracketRight`/`BracketLeft`) with `altKey`, no other modifier, so macOS Option and non-US layouts work. |

Store (zustand, `stores/model-favourites-store.ts`) and pure helpers (unit tested):

```
toggleFavourite(list, model): list        // append when absent, remove when present
moveFavourite(list, from, to): list
orderMenuOptions(options, favourites): { favourites: ComboboxOption[], rest: ComboboxOption[] }
nextFavourite(list, current, direction): model | null   // wraps; current not in list → first (next) / last (previous)
availableFavourites(list, catalogue): list               // drops models the daemon does not offer now
```

## Behavior

```
Alt+] / Alt+[ (global keymap; ignored while focus is in a terminal; acts on the active tab's chat session):
    favs = availableFavourites(stored, current model catalogue)
    if favs is empty: do nothing (no toast)
    target = nextFavourite(favs, session.currentModel, direction)
    if target == current: do nothing
    switch exactly like picking in ModelMenu (same setModel path: drafts and idle agents and running agents as today)
    brief note near the model button: "Model: <label>"
```

- Search in the menu filters the Favourites section too; an empty section hides its header.
- The Favourites header shows even when only one provider exists.
- A starred model the daemon no longer lists stays stored, is shown dimmed in Settings → Models
  (`Not available on this daemon`), and is skipped by the shortcut and the menu section.
- The star button does not close the menu and does not pick the model.
- Thinking level after a switch follows the existing clamp rules.

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| One favourite, current model is it | Shortcut does nothing |
| Current model not a favourite | Alt+] → first favourite, Alt+[ → last |
| Model switch refused by the daemon | Existing error handling of `ModelMenu`; the stored list is unchanged |
| Storage unreadable / wrong shape | Empty list, logged once, overwritten on next change |
| Same model id under two providers | Distinct favourites (key includes provider) |
| Agent compacting | Shortcut does nothing (composer is read-only) |
| Focus in a terminal, or the active tab is not a chat | Shortcut not handled |

## Acceptance criteria

- [x] Starring a model in the menu moves it into a Favourites section at the top, and it stays there after reload.
- [ ] Settings → Models lists favourites in order; drag and keyboard reorder change the order Alt+] follows; × removes. *(not checked: drag and drop and Alt+↑/↓; Up/Down buttons, ×, Add were checked)*
- [ ] Alt+] / Alt+[ cycle forward and backward, wrapping, in Chrome, Firefox and the desktop webview, and on macOS with Option. *(Chromium: cycled forward, backward and wrapping; Firefox, the desktop webview and macOS Option not run)*
- [x] The shortcut does not insert a character into the composer.
- [ ] Unavailable favourites are skipped and shown dimmed in Settings. *(not checked: skipping is unit-tested; the dimmed row was seen)*
- [x] Unit tests for every pure helper.

## TODO(verify)

- Resolved at planning (2026-12-08): `@av-pi-studio/ui-library` has no sortable primitive; the workbench already
  uses native HTML drag in `features/sessions/SessionList.tsx`, which the Models list follows, plus Up/Down
  buttons for the keyboard.
- Resolved at planning (2026-12-08): the shortcut lives in `hooks/use-shortcuts.ts` (the global keymap), and is
  ignored when focus is inside a terminal so xterm keeps Alt+] / Alt+[.
