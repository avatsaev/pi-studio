# Feature (UI) — Put a Cancelled Prompt Back in the Composer

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `composer-ui.md`, `composer-prompt-history.md` (draft store, failed-send restore),
> `agent-status-line.md` (double-Esc stop), `steering-queue-controls.md` (`mergeIntoDraft`, queued
> steers on Stop), `timeline-streaming.md` (`turn_canceled`, `agent_update`)
> Status: **built 2026-12-14.**

## Purpose

When the user stops a running prompt (Stop button or Esc Esc in the composer), the prompt they sent
goes back into the composer, text and images, so they can edit and resend it.

## Product decisions (2026-12-14, owner)

| # | Decision |
|---|----------|
| D1 | Restore **always** on a user cancel, whether or not the agent had already replied or called tools. |
| D2 | Only the window that sent the prompt **and** pressed Stop gets it back. Turns started by an extension, by another window, or stopped from another window are never restored. |
| D3 | Images come back with the text. |
| D4 | A non-empty draft is merged: restored text, a blank line, then the draft; restored images are appended after attached ones (the steer-Edit rule, `mergeIntoDraft`). |
| D5 | The cancelled message stays in the timeline and in the agent's history. Re-sending puts it there a second time. Removing it would need an in-place rewind, which `conversation-fork.md` D1 removed. |

## Ground truth (2026-12-14)

- Stop button and Esc Esc both call `Composer.tsx` `handleStop()`: compaction → `cancelCompaction`;
  otherwise `void client.agent(agentId).interrupt()` (`interrupt_agent`). The result is ignored and
  a rejection is unhandled.
- A cancelled turn produces `user_message` (already recorded at acceptance), any assistant/tool rows,
  `turn_canceled`, then one `agent_update {status: "idle"}`. Only `agent_update` ends the turn in the
  workbench (`lib/agent-status.ts`). A cancel before the prompt reached Pi (`cancelPendingStart`)
  produces the same sequence.
- Submit clears the draft (`setDraftText(sessionId, "")`, `setDraftImages(sessionId, [])`) before
  the RPC. An image-only send carries the stand-in text "Describe this image", so the timeline row's
  text is not what the user typed.
- `user_message.messageId` echoes the client-minted `clientMessageId`; it is set for rows sent by any
  window, so it does not by itself mean "this window sent it".
- Existing restores: failed send/steer (`composer-send.ts` `failUserMessage`, only while the row is
  `pending`, only into a blank draft, text only) and steer Edit (`queue-actions.ts`
  `mergeIntoDraft`/`mergePulled`, text first then draft, images appended, reads the draft at answer
  time). Neither fires on cancel.
- Queued (not yet delivered) steers stay queued after Stop; the next prompt takes them
  (`steering-queue-controls.md` S15). Unchanged here.

## Public contract

No wire, daemon or SDK change. Workbench-internal additions:

- **Own-sends record** (window-local, in memory): `clientMessageId → {sessionId, text, images}`,
  written at submit with the composer's text and images **as the user had them** (empty text for an
  image-only send). Bounded: last 20 entries per session; cleared with the session.
- **Restore intent** (window-local): `{sessionId, clientMessageId, armedAt}` set by `handleStop`,
  single-shot, expires after 60 s.

## Behavior & algorithms

```
handleStop():                                    # Stop button and Esc Esc
  if compacting: cancelCompaction(); return      # never restores
  prompt = currentTurnPrompt(session.timeline.rows)
  if prompt and ownSends.has(prompt.clientMessageId):
      intent = {sessionId, clientMessageId: prompt.clientMessageId, armedAt: now}
  client.agent(agentId).interrupt()
      .then(res => if not res.ok: intent = null; toast "Couldn't stop the agent")
      .catch(()  => intent = null; toast "Couldn't stop the agent")

on timeline row turn_canceled for the session (or agent_update idle after it):
  if intent and intent.sessionId == session and not expired
     and the cancelled turn is the one whose prompt is intent.clientMessageId:
      {text, images} = ownSends.get(intent.clientMessageId)
      mergeIntoDraft(current draft, current images, {text, images})   # D4, draft read now
      focus composer, caret at end of the restored text
  intent = null                                  # single-shot, also when not applied

on the turn ending any other way (turn_completed / turn_failed) while intent is set:
  intent = null                                  # the abort lost the race: nothing to restore
```

`currentTurnPrompt(rows)`: the first user row after the last turn-end marker in the loaded window,
i.e. the prompt that started the running turn. Steers delivered during the turn are not restored;
they are part of that turn's history like any other message.

- The restore runs once per Stop. A second Stop press while the first is in flight does not restore
  twice.
- The "(canceled)" system row stays in the timeline (D5).
- Prompt history (↑/↓) is unaffected: the cancelled row is a loaded user row like any other.
- The restored draft is persisted by the draft store like any typed draft.

## Data & persistence touchpoints

- Own-sends record and restore intent are in-memory only. After a reload, a Stop restores nothing
  (the window no longer knows it sent the prompt).
- The draft store (`draft-store.ts`, `host.storage` key `pi-studio-composer-drafts`) receives the
  restored text; images are not persisted (unchanged rule).

## Error handling & edge cases

| Condition | Expected behavior |
|-----------|-------------------|
| Stop before the agent produced anything | Prompt restored |
| Stop after replies and tool calls (D1) | Prompt restored; the partial reply stays in the timeline |
| Draft typed during the turn | Restored text, blank line, typed draft; images appended (D4) |
| Image-only prompt | Composer gets the images and empty text, not "Describe this image" |
| Window B stops a turn window A sent | Neither window restores (D2) |
| Extension-started turn (no own send) | Stop works, nothing restored |
| Stop during compaction | Compaction cancelled, nothing restored |
| `interrupt_agent` fails or answers `ok: false` | Toast "Couldn't stop the agent"; nothing restored |
| Turn finishes on its own before the abort lands | Turn ends `turn_completed`; nothing restored |
| Cancel before the prompt reached Pi (session still starting) | Prompt restored |
| Queued steers at Stop time | Stay queued (unchanged); not merged into the composer |
| Window reloaded between send and Stop | Nothing restored |
| Session switched to another tab before the cancel lands | Draft of the original session is updated (drafts are per session); visible when the user returns |

## Dependencies on other specs

- `steering-queue-controls.md`: reuses `mergeIntoDraft` and `pendingImageOf`; Stop's queue behaviour
  unchanged.
- `composer-prompt-history.md`: draft persistence rules; the failed-send restore keeps its own rule
  (blank draft only) because it fires before acceptance.
- `agent-status-line.md`: double-Esc arming is unchanged.

## Acceptance criteria

- [x] Send "abc" with an image, press Stop while the agent streams: the composer holds "abc" and the
      image; the timeline keeps the user row and "(canceled)".
- [x] Same with Esc Esc.
- [x] With "draft" typed during the turn, Stop yields "abc\n\ndraft".
- [ ] Image-only prompt restores only the image.
- [ ] A second window that stops the turn restores nothing in either window; an extension-started
      turn stopped by the user restores nothing.
- [ ] A turn that completes just before the stop lands restores nothing.
- [ ] A failed `interrupt_agent` shows a toast and no unhandled rejection.
- [x] Unit tests for `currentTurnPrompt`, the own-sends bound, and the intent state machine
      (arm, apply on cancel, clear on completion/failure/expiry).
- [ ] Verified live in a browser against the dev daemon (mock provider `#stream`) and once against
      real Pi.

## TODO(verify)

- [x] How the workbench timeline marks turn ends (is there a row or flag for `turn_completed` /
      `turn_failed` as for `turn_canceled`?) and whether `turn_canceled` carries the `turnId` that
      ties it to the prompt row; pick the turn-boundary signal `currentTurnPrompt` uses accordingly.
      **Resolved:** `turn_canceled` leaves a system row "(canceled)", `turn_failed` an error row,
      `turn_completed` no row, and the reducer drops `turnId`. So `currentTurnPrompt` takes the last
      non-steer user row after the last cancel/error row, and steers are recorded with
      `steer: true`.
- [x] Whether the mock provider's `#stream` script honours `interrupt` with a `turn_canceled`, so the
      dev-daemon check is possible. **Resolved:** yes, the mock `#stream` honours interrupt
      (`mock-provider.test.ts`).

## Live check (2026-12-14)

Dev daemon (mock `#tool slow`, which `interrupt` ends with `turn_canceled`) and web client. Esc Esc with "typed-meanwhile"
in the composer gave "#tool slow\n\ntyped-meanwhile" with the caret after the restored text and "(canceled)" kept in the
timeline. The Stop button restored text and the attached image. A second window that pressed Stop for a turn the
first window sent restored nothing in either window (drafts cleared first, because drafts persist across windows
through `localStorage`). **Not checked live:** image-only prompt (the mock has no long-running image-only script;
covered by unit tests), extension-started turn, a turn finishing just before the abort, a failing `interrupt_agent`
toast, and a real-Pi run (the fork check below used real Pi, but not Stop).
