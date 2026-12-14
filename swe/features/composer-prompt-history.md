# Feature — Prompt history, drafts that survive a reload, failed-send recovery

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: [composer-ui.md](composer-ui.md), [timeline-streaming.md](timeline-streaming.md)
> Status: built 2026-12-08 (browser-checked on Chromium against the mock provider; desktop restart not run).

## Purpose

Three composer gaps:

1. No way to bring back an earlier prompt without retyping or copying it.
2. Draft text lives only in memory (`stores/draft-store.ts`), so a reload or app restart loses it.
3. A refused send marks the user row failed and toasts (`composer-send.ts`), but the text is already
   cleared from the composer; the user must copy it back out of the failed row.

Client-only. Images are out of scope (not stored, not restored).

## Public contract

| Piece | Contract |
|---|---|
| History source | The user rows (`user_message`) already loaded in this agent's timeline, newest first. No separate stored list (owner choice "a"). |
| Draft persistence | `host.storage` key `pi-studio-composer-drafts`: `{ version: 1, drafts: Record<sessionId, { text: string, updatedAt: number }> }` |
| Failed send | The prompt text goes back into the composer when the composer is empty. |
| Stopped turn | Stop puts the cancelled prompt (text and images) back too; see [cancel-prompt-restore.md](cancel-prompt-restore.md). |

Pure helpers (unit tested):

```
historyEntries(rows): string[]                 // user texts, newest first, consecutive duplicates collapsed
nextHistoryIndex(index, direction, length): number | null
shouldEnterHistory(text, caret, key): boolean  // ArrowUp only at caret 0 or empty draft; ArrowDown only at end
pruneDrafts(drafts, liveSessionIds, now): drafts  // drop empty, deleted sessions, older than 30 days, cap 200
```

## Behavior

```
ArrowUp in composer (no menu open, not compacting):
    if shouldEnterHistory: 
        if not browsing: stash current draft as "working text"
        index = next older entry; replace text; caret to end
ArrowDown while browsing:
    index = next newer; past the newest → restore stashed working text, leave browsing
any edit while browsing: the text becomes an ordinary draft; leave browsing (no stash restore)
Esc while browsing (before the status-line double-Esc rule): restore working text, leave browsing
send: leave browsing; clear draft as today
```

Drafts:

```
on setDraft / replaceDraft: write through to host.storage, debounced 500 ms, flushed on pagehide
on startup (before first composer render): load, prune, seed draft-store.drafts
on session delete/archive: remove its entry
```

Failed send / steer:

```
on send refused (composer-send catch) or steer refused (Composer.tsx `submit`, steer branch:
                 `{ok:false}` or a rejection):
    if composer draft for the session is empty: setDraft(session, prompt)
    else: leave the draft as it is; the failed user row keeps the text and its Copy action
          (timeline-copy-actions.md) is the way back (the toast store has no action buttons)
```

## Error handling & edge cases

| Condition | Expected behavior |
|---|---|
| Multi-line draft, caret not on first line | ArrowUp moves the caret as usual, no history |
| Slash-command menu open | Arrow keys move the menu highlight (existing rule) |
| Timeline only partly loaded | History covers loaded rows only; no extra fetch |
| No user rows | ArrowUp does nothing |
| Storage unreadable / wrong shape | Ignored, logged once; drafts start empty; file overwritten on next save |
| Storage write fails (quota) | Draft stays in memory; no toast |
| Two windows on the same draft | Last write wins; no live sync between windows |
| `set_editor_text` effect | Persists like typing |
| Prompt with images fails | Text restored; images not restored |
| Send refused after the user typed new text | Draft kept; the failed row's Copy recovers the prompt |

## Acceptance criteria

- [x] In a chat with three prompts, ArrowUp from an empty composer shows them newest first; ArrowDown returns to the original draft.
- [x] Typing after recall keeps the edited text as the draft. *(unit-tested, not driven live)*
- [ ] A typed draft is still there after a page reload and after a desktop app restart. *(not checked: desktop app restart)*
- [x] A draft of a deleted session is gone from storage after the next start. *(unit-tested only)*
- [x] Sending to a stopped daemon puts the prompt back into the empty composer.
- [x] Unit tests for every pure helper, including caret rules and pruning.

## TODO(verify)

- Resolved at planning (2026-12-08): the steer refusal is handled in `Composer.tsx` `submit` (steer branch);
  `host.storage` is synchronous by contract (`host/types.ts`: a host with async storage loads before the
  first render), so drafts can seed the store at startup.
