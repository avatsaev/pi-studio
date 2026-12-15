# Feature — Context Shake (local context reduction, ported from oh-my-pi)

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `context-compaction.md` (compaction rows, context meter, `/compact`),
> `conversation-fork.md` (process-less session-file work), `daemon-performance.md` (idle process
> close, session file worker), `timeline-figures.md` (per-agent files removed with the agent),
> `agent-sessions.md` (agent records, lazy resume), `websocket-protocol` architecture
> Status: **built 2026-12-14** in sprints 190–192 (`swe/sprints/PLAN.md`); live results in `packages/server/docs/context-shake-live-results.md`. Resume risk proven (§ Ground truth, P1). D1-D7
> confirmed by the owner 2026-12-14; automatic maintenance and the Context settings category added
> the same day at the owner's request, modelled on oh-my-pi's Context settings (D8-D11).

## Purpose

Let a user **shrink a session's model context without a model call**. Shake replaces heavy, old
content (large tool results, large fenced or XML blocks, oversized tool-call exchanges) with short
placeholders that point to a saved copy of the original, and keeps the recent part of the
conversation untouched. It is fast, free, deterministic, and recoverable: the agent can read the
saved copy when it needs it, and the session file keeps every original message.

It complements `/compact` (an LLM summary that replaces older history). Shake keeps the structure
of the conversation and every user and assistant message; it only removes bulk.

The design ports oh-my-pi's `shake` (`packages/agent/src/compaction/shake.ts` and
`packages/utils/src/shake-text.ts`, MIT, © Mario Zechner, Can Bölük, Stencil Labs) to Pi's session
format. It is a port, not a copy: omp's message, entry and artifact types differ from Pi's.

## Product decisions (2026-12-14, owner)

| # | Decision |
|---|----------|
| D1 | Version 1 has **manual shake** (a "Shake" action in the context meter popover and a `/shake` built-in in the composer) **and automatic shake** (D8). |
| D2 | Shake is **refused while the agent is running or compacting**, like `/compact` (no queueing, no abort). |
| D3 | Shake writes Pi `context_edit` entries; it never rewrites or deletes session-file lines. The timeline keeps showing the original messages, with a divider row where the shake happened. |
| D4 | Version 1 **does not remove reasoning (thinking) blocks**. See TODO(verify) T1. |
| D5 | Every elided region's original text is saved under `$PI_STUDIO_HOME/shake/<agentId>/` and the placeholder names that absolute path, so the agent can read it back with its ordinary `read` tool. |
| D6 | One preset in version 1, matching omp's manual `/shake`: keep the newest ~4,000 tokens untouched, no minimum-savings threshold. A shake that finds nothing to remove answers `nothing_to_shake` and writes nothing. |
| D7 | The workbench shows the result in the divider row: tokens before, estimated tokens after, regions removed. |
| D8 | **Automatic maintenance works like omp's:** one trigger (a percentage of the model's window or a fixed token count) and a method order. When context reaches the trigger, the methods run in order: **shake** first, then **summarize** (Pi's compaction) if shake did not get context under the recovery band (80 % of the trigger). Shake is a method, not a separate feature with its own threshold. |
| D9 | A new **Context** category in the Settings dialog has one section, **Compaction**, with omp's four controls: Auto-Compact, Compaction Method Order, Compaction Threshold (%), Compaction Token Limit. Shake internals (what it removes, protected windows, minimum savings, the shake target) are **not** settings: they are fixed to omp's presets. |
| D10 | Settings are **daemon-wide** (every agent and workspace), stored by the daemon, and take effect at the next turn of every agent, including running ones, without restarting Pi processes. |
| D11 | Pi Studio's trigger **governs** automatic compaction. Pi's own `settings.json` is never written. Pi's threshold compaction is cancelled when Pi Studio's settings say it should not run (Auto-Compact off, or context still under Pi Studio's trigger). Pi's **overflow** recovery is never cancelled: it is the safety net when a request is rejected as too long. |

## Ground truth (verified 2026-12-14 against the bundled Pi 1.9.1)

- **Pi has the storage shake needs.** A `context_edit` session entry `{targetId, replacement}`
  replaces one earlier entry's content in the model context (`replacement: {content}`) or omits it
  (`replacement: null`). Message metadata (role, tool-call id, tool name) is kept. The latest edit
  per target wins (`buildSessionProjection`). Editable content: user, assistant, tool-result and
  custom-message content (`ContextEditableContent`).
- **The SDK appends edits without a Pi process.** `SessionManager.open(file).appendContextEdit(targetId,
  replacement)` appends one line and returns the new entry id. `appendCustomEntry(customType, data)`
  appends an entry that never enters model context.
- **An extension cannot do this at an arbitrary time.** Extensions only propose `context_edit`
  entries at turn boundaries (`turn_end`, `agent_before_settle`); `ctx.sessionManager` is read-only.
  A manual, idle-time shake therefore has to be done by the daemon on the session file.
- **The daemon already does process-less session-file work** (fork: `session-fork.ts`, in the
  session file worker thread) and can close an agent's Pi process while keeping its resume handle
  (`AgentManager.closeIdleSession`; the next prompt resumes with `switch_session`).
- **Session hydration ignores `context_edit` entries** (`session-hydration.ts` maps only messages,
  displayed custom messages and compactions), so the timeline keeps the original content after a
  shake, which is D3's intended behavior.
- **Pi exports a token estimator** (`estimateTokens(message)`, chars/4 heuristic) usable as shake's
  tokenizer, so token counts agree with Pi's own context estimates.
- **Extensions can shake at the end of a turn.** A `turn_end` handler returns
  `{entries: [...event.entries, ...drafts]}`; allowed drafts are `custom`, `custom_message`,
  `context_edit` and `compaction`. Pi commits them after the turn's assistant and tool-result
  messages are persisted; later handlers see earlier proposals in `event.entries` and a rebuilt
  `event.context`. `ctx.getContextUsage()` gives `{tokens, contextWindow, percent}` (`tokens` is
  `null` right after a compaction). Not setting `continue` leaves the run's natural flow alone.
- **Pi's threshold check counts context edits.** `_checkCompaction` (`dist/core/agent-session.js`)
  estimates the context from the edited projection (`estimateProjectedContextTokens`) whenever the
  branch holds a `context_edit`, instead of the last response's usage, and runs after turn-end
  entries are committed. A turn-end shake that brings the estimate under Pi's threshold (window −
  `compaction.reserveTokens`, default 16,384) therefore prevents Pi's threshold compaction; one that
  does not leaves compaction to run as usual. Proven by P2 below.
- **Built-in extensions are self-contained.** They may import only Node built-ins and what Pi
  supplies (`@earendil-works/pi-coding-agent`), never workspace packages, and the single binary
  copies each extension file by name (`scripts/build-binary.mjs`). Code shared by the extension and
  the daemon must therefore live under `providers/pi/builtin-extensions/` as Pi-loadable modules
  that the build copies alongside.
- **There is no Context category today.** Settings categories are registered in the workbench's
  `settings-categories.ts`, each gated by a server capability. Daemon-wide settings already exist in
  two shapes: a `config.json` key with an RPC (`daemon.update.autoCheck`) and a per-feature settings
  file (`viewer-settings.json`).
- **Pi's compaction hooks** (bundled 1.9.1, `dist/core/agent-session.js`):
  - Pi's automatic trigger is fixed to `contextTokens > window − compaction.reserveTokens`
    (16,384 by default); there is no percentage or token-count setting.
  - `compaction.enabled: false` turns off threshold **and** overflow compaction (`_checkCompaction`
    returns first), so Pi Studio must not use it to switch automatic compaction off.
  - An extension's `session_before_compact` handler sees `reason` (`manual`, `threshold`,
    `overflow`) and can return `{cancel: true}`. Pi has already emitted `compaction_start` by then,
    so a cancel ends that compaction as cancelled (T10).
  - `ctx.compact()` (extension-triggered compaction) aborts the current run first, like manual
    `/compact`. It is only safe once the run has settled.
- **omp's model** (`packages/coding-agent/src/session/context-settings.ts`,
  `config/compaction-threshold.ts`, `packages/agent/src/compaction/shake.ts`, read 2026-12-14):
  - Context tab, Compaction group: `compaction.enabled` "Auto-Compact" (default on),
    `compaction.methodOrder` "Compaction Method Order" (default
    `remote, snapcompact, handoff, shake, soft`), `compaction.thresholdPercent` "Compaction
    Threshold" (Default or 10-95 %), `compaction.thresholdTokens` "Compaction Token Limit" (Default
    or 25K-500K; overrides the percentage). Default means the window less its reserve.
  - A threshold pass that leaves context above the recovery band (80 % of the trigger) advances to
    the next method; that is what stops repeated no-op shakes.
  - Automatic shake uses `DEFAULT_SHAKE_CONFIG` (protect the newest 16,000 tokens, shake only when it
    saves ≥ 4,000, fenced blocks ≥ 400 tokens); manual `/shake` uses `AGGRESSIVE_SHAKE_CONFIG`
    (protect 4,000, no minimum saving).
- **P1 — resume after an external edit works (throwaway proof, 2026-12-14).** Procedure: an isolated
  Pi home (`PI_CODING_AGENT_DIR`, `PI_CODING_AGENT_SESSION_DIR`, `HOME` under `/tmp`), a local
  OpenAI-compatible fake provider that scripts replies and records every request, and Pi started the
  way the daemon starts it (`pi --mode rpc`, plus `--offline -ne -ns -nc` to keep the proof isolated).
  1. Process 1 runs one turn: a `bash` call whose result is 800 lines. Process 1 exits.
  2. With no Pi process alive, the SDK appends one `context_edit` replacing that tool result with a
     placeholder naming a saved-copy file.
  3. A fresh process loads the file with `switch_session` (the daemon's resume path) and runs a
     second prompt.

  All 15 checks passed: the edit appended exactly one line; `switch_session` accepted the file;
  model and session file were restored; no error event; the provider request after resume kept the
  message order `user, assistant, tool, assistant, user`, carried the placeholder instead of the
  800-line output, and the tool call still paired with its result by id; the original output is
  still in the session file; the new turn's entries chain through the `context_edit`; reopening
  the file still projects the placeholder. Control: before the edit the model received the full
  output. The proof script was throwaway and is not in the repo.
- **P2 (T9) — a turn-end shake governs Pi's threshold compaction (throwaway proof, 2026-12-14).**
  Same isolated harness as P1, plus a test extension loaded with `-e` and Pi's threshold lowered to
  10,000 tokens (fake model window 14,000, `compaction.reserveTokens` 4,000). One prompt makes the
  model run `bash` with a ~10.8k-token output, then answer. Three runs:

  | Run | `turn_end` edit on the turn that crossed the threshold | Compactions | Provider requests |
  |---|---|---|---|
  | Control | none | 2 (`threshold`, after each turn) | 4 |
  | Shake | the tool result replaced by a one-line placeholder | **0** | 2 |
  | Weak edit | the user message shortened (context stays over 10k) | 2 (`threshold`) | 4 |

  Findings:
  - Pi re-estimates context from the edited projection: after the shake, the next turn's
    `ctx.getContextUsage().tokens` was 715 instead of 11,766, and Pi did not compact.
  - An edit that leaves context over the threshold does not suppress compaction.
  - **Pi checks the threshold at every turn boundary, mid-run too**, not only when the run ends: the
    control compacted right after the tool-call turn, before the model's next request. Automatic
    shake must therefore run on the `turn_end` of the turn that crosses the trigger (as
    § Automatic maintenance does); acting only when the run ends is too late.
- **P3 (T7) — a `turn_end` draft reaches RPC clients live (throwaway proof, 2026-12-14, Pi 1.9.1).**
  Same isolated harness as P1 (fake provider, `pi --mode rpc --offline -ne -ns -nc -e <test
  extension>`). The extension's `turn_end` handler returned `{entries: [...event.entries, {type:
  "custom", customType, data}]}` on every turn, plus one `context_edit` draft (a tool result
  replaced by a placeholder). Results:
  - Every committed draft produced one `entry_appended` RPC event carrying the full entry (`id`,
    `parentId`, `type`, `customType`, `data`; for the edit `targetId`, `replacement`). The ids match
    the session file lines. Source: `_commitBoundaryDrafts` emits `entry_appended` per appended entry.
  - Order on the wire: the turn's `message_end` events, then `entry_appended` (custom, then the
    context edit, in draft order), then the RPC `turn_end`, then the next `turn_start`. The entries
    chain after the turn's `toolResult` entry.
  - No extension error, nothing on stderr. **No session-file read is needed**: the daemon's recorder
    can map the `pi-studio-shake` marker from `entry_appended`, as § Automatic maintenance assumed.
- **P4 (T10) — an extension cancel of a threshold compaction (throwaway proof, 2026-12-14).** The
  extension returned `{cancel: true}` from `session_before_compact` when `reason == "threshold"`
  (window 14,000, reserve 4,000; two prompts, the first with a ~10k-token tool result). Observed per
  cancel, in order: `compaction_start {reason: "threshold"}` → (hook runs, same millisecond) →
  `compaction_end {reason: "threshold", aborted: true, willRetry: false}` with **no `result` and
  no `errorMessage`**; the extension's `session_compact_failed` hook fires with `aborted: true`,
  `errorMessage` unset. Nothing else follows: no `auto_retry`, no error event, no summary request
  to the provider, no `compaction` entry, and the run completes normally (`agent_end`,
  `agent_settled {aborted: false}`).
  - **Pi repeats the cancelled attempt at every check, not once.** Over the two prompts it emitted
    5 start/end pairs: after the crossing turn (before the next model request), after `agent_end`,
    once more **between `agent_settled` and the next prompt** (Pi's pre-prompt check), and the same
    again for the second prompt. Each pair would be a "Compaction canceled" divider, so the daemon
    must drop them (T10's concern is confirmed).
  - The `compaction_end` of a cancel is indistinguishable from one a user ended with
    `abort_compaction` (both `aborted: true`, no result, no message), so the daemon cannot recognise
    it from the pair alone.
  - **In-band marker works.** `ctx.ui.setStatus("pi-studio-maintenance", "cancelled-threshold")`
    called from the cancel branch arrived as an `extension_ui_request {method: "setStatus",
    statusKey, statusText}` **between** `compaction_start` and `compaction_end` of that pair (RPC
    stdout is ordered). It is ephemeral (nothing written to the session file).
- **P5 (T11) — `ctx.compact()` from `agent_settled` (throwaway proof, 2026-12-14).** Window 40,000,
  reserve 6,000 (Pi's point 34,000), `keepRecentTokens` 8,000; three 7k-token prompts to fill the
  context, then a last prompt. The test extension set a pending flag at a `turn_end` at or above
  its trigger and called `ctx.compact()` from `agent_settled` when the context was still above 80 %
  of the trigger. Results:
  - **Starts cleanly.** The run had already settled (`agent_end` came first; `ctx.isIdle()` was true
    in the handler); no `abort`, no aborted `agent_end`/`agent_settled`, no error event. The
    compaction runs as `reason: "manual"` (`compaction_start {reason: "manual"}` → `compaction_end
    {reason: "manual", result: {summary, firstKeptEntryId, tokensBefore: 30380,
    estimatedTokensAfter: 8406, …}, aborted: false, willRetry: false}`), writes one `compaction`
    entry, and the extension's `onComplete` receives the same result. The delay was the fake
    provider's 1.5 s summary reply.
  - **Event order quirk.** `compaction_start` reached the RPC client **before** that run's
    `agent_settled` event (Pi emits `agent_settled` to extensions first; `ctx.compact()` begins
    emitting synchronously), and `agent_settled` and a `queue_update` arrived during the
    compaction. The daemon must not treat that `agent_settled` as "idle": compaction is still
    running.
  - **State while it runs.** `get_state` → `isCompacting: true`, `isStreaming: false`. `prompt` is
    refused with `Cannot submit a prompt while compaction is in progress. Wait for compaction to
    finish and retry.` (also with `streamingBehavior: "steer"`). `follow_up` is **accepted**
    (`disposition: "queued"`) and **not delivered** after the compaction ended
    (`pendingMessageCount` stayed 1), so the daemon must keep refusing sends while compacting
    (D2/`busy`) rather than rely on Pi.
  - **When trigger = Pi's point, the settle-time summary is unnecessary.** Pi compacted by itself
    after the crossing turn's `turn_end`, before the next model request (`reason: "threshold"`,
    one compaction, two summary requests: history plus the split-turn prefix); at `agent_settled`
    the context was 14,302 (below the band), so the handler skipped. **When the trigger is lower**
    and Pi's own point is not crossed, Pi does nothing and only the settle-time `ctx.compact()`
    summarizes. **When both are crossed in one run** (trigger lower, Pi's point crossed too), Pi's
    mid-run compaction runs first and the settle handler skips; there is still exactly one
    compaction.
  - **`getContextUsage().tokens === null` right after a compaction.** A first harness run called
    `ctx.compact()` at settle although the tokens were `null`; Pi had just compacted (fixture whose
    kept tail was one 10k-token message left the context above its point, so Pi compacted twice) and the
    manual compaction ended with `compaction_end {reason: "manual", aborted: false, errorMessage: …}`
    (message text not captured; Pi throws "Already compacted" when the branch ends with a compaction).
    A `null` reading must therefore mean "skip", not "above the band".
  - `ctx.getContextUsage()` at a tool-call turn's `turn_end` already counts that turn's tool results
    (estimated), so the crossing is visible on that turn, not one turn late.

## Behavior

### Manual shake (daemon)

```
handleShake(agentId, mode):
  require agent exists, provider supports shake            else rpc_error not_found / unsupported
  manager.runExclusive(agentId, "shake"):                   busy turn/compaction → rpc_error busy
    if a live Pi process is attached:
      detach + close it and AWAIT the exit (not the background close closeIdleSession uses):
        nothing may append to the file while the daemon writes it
      save the resume handle on the record (as closeIdleSession does)
    file ← record.persistence.nativeHandle                  none → rpc_error not_shakeable
    in the session file worker:
      branch ← SessionManager.open(file).getBranch()
      plan ← planShake(branch, preset(mode), estimateTokens)
      if plan.items is empty → answer {outcome: "nothing_to_shake", tokensBefore}
      write one spill file per shake: shake/<agentId>/<shakeId>.log
        (regions numbered from 1, each with label, tool name, args summary, original text)
      for each item: appendContextEdit(item.targetId, {content: item.replacement})
      appendCustomEntry("pi-studio-shake", {shakeId, tokensBefore, tokensAfter, regions, spill})
    record the timeline row (live: `compaction` stream event, § Protocol)
    answer {outcome: "shaken", shakeId, tokensBefore, estimatedTokensAfter, regions}
  next prompt: normal lazy resume (switch_session) → model sees the edited context
```

As built (sprint 191/004): the divider is one **completed** `compaction` row appended when the shake
ends (no `started` row, since a shake that finds nothing would leave it open; other windows get
`busy`, not a "Shaking context…" indicator); the claim is also refused with `busy` while Pi
Studio holds queued messages (the process close would lose them); `nothing_to_shake` still
closes the process and the next prompt resumes it.

Write order matters: the spill file is complete and on disk before any edit names it, and the
`pi-studio-shake` marker is written last, so a crash midway leaves only valid edits whose
placeholders resolve, and no divider for an incomplete shake.

### Automatic maintenance (built-in Pi extension)

A second built-in extension, `maintenance.ts`, loaded with `-e` beside `figures.ts` in every
agent session (not the model-list process). The daemon passes `PI_STUDIO_SHAKE_DIR`
(the shake root `$PI_STUDIO_HOME/shake`; the extension adds `PI_STUDIO_AGENT_ID`, as figures does) and
`PI_STUDIO_CONTEXT_SETTINGS` (the settings file path).
Settings are re-read only when the file's mtime changes; a missing file means defaults, an
unreadable one keeps the last good values and is logged once.

```
trigger(window) =  thresholdTokens > 0  ? thresholdTokens
                :  thresholdPercent > 0 ? window × thresholdPercent / 100
                :  window − piReserveTokens                      "Default", same point as Pi
recoveryBand    =  0.8 × trigger

on turn_end(event, ctx):                                         every completed turn, mid-run too
  if not enabled or event.outcome != "completed" → return
  tokens ← ctx.getContextUsage().tokens ?? estimate(event.context)
  if tokens < trigger → return
  if "shake" in methodOrder:
    plan ← planShake(branch + event.entries, DEFAULT_SHAKE_CONFIG,
                     targetTokens: recoveryBand)
    if plan.savedTokens ≥ 4,000:
      write the spill file, then
      return {entries: [...event.entries, ...plan.contextEditDrafts,
                        custom "pi-studio-shake" {shakeId, auto: true, …}]}
      tokens ← plan.tokensAfter
  if tokens ≥ recoveryBand and "summarize" in methodOrder:
    summarizePending ← true                                      next method, once the run settles

on agent_settled(event, ctx):
  tokens ← ctx.getContextUsage().tokens
  if summarizePending and tokens != null and tokens ≥ recoveryBand: ctx.compact()
                                                                 idle: nothing to abort (P5)
  summarizePending ← false                                       null = just compacted: skip

on session_before_compact(event, ctx):
  if event.reason == "threshold":
    if not enabled or tokens < trigger:
      ctx.ui.setStatus("pi-studio-maintenance", "cancel")        in-band marker (P4)
      return {cancel: true}                                      Pi Studio's trigger governs (D11)
    ctx.ui.setStatus("pi-studio-maintenance", "proceed")         Pi's compaction goes ahead
  overflow and manual: never touched
```

- **Default trigger = Pi's point.** With both threshold settings at Default, shake runs at the turn
  that crosses Pi's own point, before Pi's end-of-run check; Pi's check then counts the edits
  (§ Ground truth) and only compacts when shake did not get under its point, which is exactly the
  "summarize" step.
- **No loop.** A shake that cannot save 4,000 tokens writes nothing; regions holding a placeholder
  are never re-shaken; staying above the recovery band moves on to summarize, and the summary resets
  the picture (omp's rule).
- **Why summarize waits for the run to settle.** `ctx.compact()` aborts the current run; at
  `agent_settled` there is nothing left to abort. Long tool loops that overflow the window
  mid-run are caught by Pi's overflow recovery, which is never cancelled.
- **Prompt cache.** Every shake changes earlier messages, so the next request misses the provider's
  prompt cache from the first edited message on (T8).
- **Live divider.** The daemon's session recorder sees the committed `pi-studio-shake` entry
  (`entry_appended`, proven by P3: it arrives before the turn's RPC `turn_end`, so no session-file
  read is needed) and records a `compaction` row with `method: "shake"` and `reason: "threshold"`;
  hydration maps the same entry after a restart. A summary started by `ctx.compact()` arrives as an
  ordinary compaction with `reason: "manual"` (P5) and shows as one.
- **Cancelled compactions are not dividers (P4).** Pi announces `compaction_start` before the
  extension's cancel and repeats the attempt at every turn boundary, after `agent_end` and before
  the next prompt, so one cancelled crossing produces several start/end pairs. The daemon holds a
  `threshold` `compaction_start` until the extension's `setStatus` marker for `pi-studio-maintenance`
  arrives (it follows within the same millisecond): `cancel` drops the start and its
  `compaction_end {aborted: true}`; `proceed` releases the start so the real compaction shows as
  usual. The marker is the only reliable signal: a cancel's `compaction_end` looks exactly like a
  user-aborted one. A `threshold` start with no marker (extension not loaded) is released at the
  next event.
- **Settle-time summary is a no-op in the common cases (P5).** With the trigger at Pi's point Pi
  compacts mid-run itself and the settle handler finds the context under the band; with a lower
  trigger and Pi's point not crossed, the settle-time `ctx.compact()` is the only compaction; if
  both are crossed Pi's runs first. `compaction_start` for it can precede that run's
  `agent_settled` on the wire; while it runs `isCompacting` is true, `prompt` is refused and
  `follow_up` is queued but never delivered, so the daemon keeps the agent `busy` from
  `compaction_start` to `compaction_end` (D2) and refuses sends.
- **Busy state.** A shake runs inside a turn, so it never claims the agent and never shows
  "Shaking context…"; only its completed divider appears.

### Planner (port of omp's progressive shake, pure, no I/O)

The planner and the text helpers live under `providers/pi/builtin-extensions/shake/` so the
automatic extension can load them inside Pi and the daemon's session file worker can import them
for manual shake; the binary build copies the folder.

Inputs: the active branch entries after the latest compaction boundary (`firstKeptEntryId`;
earlier entries are not sent to the model), a token estimator, and the preset: manual shake uses
omp's `AGGRESSIVE_SHAKE_CONFIG` (D6), automatic shake omp's `DEFAULT_SHAKE_CONFIG` with the
recovery band as `targetTokens` (§ Automatic maintenance). Presets are constants, not settings.

1. **Collect regions** (tail-protected: skip anything inside the newest `protectTokens`):
   - tool results (paired with their tool call by `toolCallId`), flagged as dead weight when
     useless (empty or error-only) or superseded (a later read of the same file, or a later
     edit/write to it);
   - fenced (```` ``` ````/`~~~`) and column-zero XML blocks ≥ `fenceMinTokens` inside user,
     assistant and displayed custom-message text (`shakeBlockRanges`);
   - tool-call exchanges whose call input has a string argument ≥ `toolCallArgMinTokens`
     (e.g. a large `write` content).
2. **Score** each region algorithmically in [0, 1]: recency, region kind, dead-weight signals
   (omp `scoreShakeRegionsAlgorithmically`; no external ranker in Pi Studio).
3. **Plan** in ascending score order: dead weight is elided first; low-relevance regions are
   structurally compacted when that saves ≥ 35 % and ≥ 48 tokens (head lines, tail lines, and
   error/diff/heading/declaration anchor lines, plus a footer), otherwise elided; an oversized
   exchange is collapsed (call arguments emptied, result replaced by a one-line note). Without a
   token target (manual shake), it compacts at most the top 30 % of non-dead-weight regions and
   elides the rest, as omp's unbudgeted manual shake does. With a target (automatic shake), it
   stops as soon as the estimate reaches the target.
4. **Never touched:** the newest user message, the latest assistant reply, anything in the
   protected tail, user-message text outside fenced/XML blocks, image blocks, results of the
   protected tools (`skill` and reads of skill files), expanded `/skill:` blocks
   (`<skill name=… location=…>`), a region whose placeholder would not be smaller than it, and
   anything already replaced by a shake placeholder or compacted (a compacted block's footer
   follows its closing line; a second shake does not re-shake its own output).

Placeholders and footers use omp's exact wording so a model trained on either reads them the same:

```
[shaken ~1234 tokens — recover: /abs/path/shake/<agentId>/<shakeId>.log (region 3)]
[… 412 lines compacted (~5120 tokens) — recover: /abs/path/… (region 4)]
[collapsed 1 tool call (write) — recover: /abs/path/… (region 5)]
```

Replacement mechanics on Pi's types:

| Region | Edit |
|---|---|
| Tool result | `context_edit` on the `toolResult` entry; content becomes one text block (placeholder or compacted text); image blocks in the result are kept |
| Block in a text message | `context_edit` on that message entry; content is the same blocks with the region's character range replaced |
| Exchange collapse | two edits: the assistant entry (same blocks, that `toolCall`'s `arguments` replaced by `{}`) and the `toolResult` entry (the collapse note) |

A message with several regions gets one edit holding all of its replacements (the latest edit per
target wins, so edits must be cumulative per entry, including over an earlier shake's edit).

### Fork, delete, archive

- **Fork** (`agent_fork_request`) copies the branch, including its `context_edit` and
  `pi-studio-shake` entries, so the fork keeps the reduced context; its placeholders point at the
  source agent's spill files. Spill folders follow the figure rule: removed with the agent unless a
  fork lists the source folder (as `figureSources` does for figures). T3 resolved (sprint 190/004): a fork lists the source folder via `figureSources`.
- **Delete** removes `shake/<agentId>/`; orphans are swept at daemon start, like `figures/`.
- **Archive** keeps it.

### Timeline and UI

- **Divider row.** A shake is one timeline row, rendered like a compaction divider:
  "Shaken: 84k → ~31k tokens (12 regions)". Live, it arrives as a `compaction` stream event with
  `method: "shake"` (§ Protocol). Hydration maps each `pi-studio-shake` custom entry to the same
  row, so the divider survives a daemon restart.
- **Transcript.** Original messages stay visible above the divider (D3).
- **Context meter popover:** a "Shake" button next to "Compact now", disabled while running or
  compacting, with a one-line description ("Remove heavy old tool output, no model call").
- **Composer:** `/shake` client-side built-in, listed in the slash-command picker beside
  `/compact`.
- **Meter after a shake:** shows `~estimatedTokensAfter` until the next stats poll returns a real
  value, exactly as after a compaction (`context-compaction.md` G5).
- **Automatic shake divider** reads "Context shaken · 92k → ~64k · 9 regions (auto)".

## Settings (Context category)

A new **Context** category in the Settings dialog, after Extensions, shown when the daemon
advertises `contextSettings`. One section, **Compaction**, with omp's controls, labels and choices:

| Control | Setting | Default | Choices |
|---|---|---|---|
| Auto-Compact (switch): "Automatically compact context when it gets too large" | `compaction.enabled` | on | |
| Compaction Method Order (select) | `compaction.methodOrder` | Shake, then summarize | Shake, then summarize: "Remove old tool output first: instant, free, recoverable. Summarize with the model only if context stays above 80 % of the threshold." · Summarize only: "Always summarize older history with the model." |
| Compaction Threshold (select): "Percent threshold for context maintenance" | `compaction.thresholdPercent` | Default (-1) | Default "Window less its reserve" · 10 % … 95 % with omp's descriptions (50 % "Halfway point", 70 % "Balanced", 80 % "Typical threshold", 95 % "Near context limit") |
| Compaction Token Limit (select): "Fixed token limit; overrides percentage if set" | `compaction.thresholdTokens` | Default (-1) | Default "Use percentage-based threshold" · 25K, 50K, 100K, 150K, 200K, 300K, 500K |

- Under the section, one line shows the effective trigger for a 200K window, e.g. "On a 200K
  window, compaction starts at 140K tokens." It follows the precedence (token limit, then
  percentage, then Default) so the user sees which setting wins. A token limit larger than the
  active model's window never triggers; the line says so.
- The three other controls are disabled while Auto-Compact is off.
- Changes save on commit (switch toggle, select change), like the Daemon category's automatic-check
  switch. Another window's change arrives as a broadcast and updates the open dialog.

**Storage.** `$PI_STUDIO_HOME/context-settings.json` (0600, `.passthrough()` schema, optional
fields, defaults applied by the daemon). A damaged file is set aside as
`context-settings.json.corrupt-<timestamp>` and defaults are used, like the other settings files.
The daemon writes it atomically (temp file + rename), so the extension never reads half a file.

## Protocol (append-only)

| Message | Shape |
|---|---|
| `agent_shake_request` | `{agentId}` (an optional `mode` is reserved for later presets) |
| `agent_shake_response` | `{outcome: "shaken" \| "nothing_to_shake", shakeId?, tokensBefore, estimatedTokensAfter?, regions?}` |
| Refusal | `rpc_error`: `not_found`, `busy`, `unsupported` (provider without shake, e.g. mock unless implemented), `not_shakeable` (no session file yet) |
| Stream event | existing `compaction` event plus new optional fields `method: "shake"` and `regions`; `phase` `started` then `completed` / `failed`; no `reason` |
| Feature flag | `server_info.features.contextShake` gates the UI |
| `context_settings_request` | `{}` → `context_settings_response {compaction: {enabled, methodOrder, thresholdPercent, thresholdTokens}}` |
| `context_settings_set_request` | `{compaction: partial}` → the same response with the effective values; invalid → `rpc_error invalid` |
| `context_settings_update` | broadcast to every session after a change (push family with a real schema) |
| Feature flag | `server_info.features.contextSettings` gates the Context category |

Reusing the `compaction` event keeps old clients working: they show a shake as a compaction
divider. TODO(verify) T4: confirm the workbench renders a `compaction` row with no `reason` and no
`summary` without a broken label.

## Provider contract

`AgentClient.shakeSession?(handle, opts)` — optional, process-less, like `forkSession`: it runs in
the session file worker and returns the plan result. Only `agent/provider-contract.ts` is imported
outside `agent/` (invariant 3). The mock provider implements a scripted shake so the dev daemon can
exercise the UI.

## Limits (shared-server safety, invariant 10)

- One shake at a time per agent (`runExclusive`), and the planner runs in the existing session file
  worker, never on the event loop.
- No new process is spawned for a shake; the process it closes is resumed lazily by the next
  prompt.
- Spill writes are capped per agent (proposal: 500 MiB, the figure folder cap); a shake that would
  exceed the cap is refused with an explicit error, never partially written. Automatic shake skips
  instead and logs once per process.
- Automatic maintenance does no work below the trigger beyond one cached settings check and Pi's
  own usage figure; the planner runs only above it, at most once per turn, and at most one summary
  is requested per settled run.
- A settings change is one file write plus one broadcast; no Pi process is restarted.

## Error handling and edge cases

- Running or compacting → `busy`. An `agent_ui` dialog pending → `busy` (closing the process would
  drop it; the idle reaper keeps such processes for the same reason).
- No session file (an agent that never ran) → `not_shakeable`.
- Session file unreadable or not a Pi session → `rpc_error` with the cause; nothing written.
- Nothing eligible → `nothing_to_shake`; no spill file, no edit, no divider.
- The latest compaction boundary hides most history → only entries after it are considered.
- A second shake after a first → regions already holding a placeholder are skipped; the new plan's
  edits build on the latest projection, not the raw entries.
- Daemon crash midway → see the write order above; at worst some edits exist without a divider.

## Later phases (not in version 1)

- **Overflow recovery by shake** (shake instead of compacting when the provider rejects a request as
  too long).
- **omp's other Context controls:** per-model thresholds (`compaction.modelThresholds`), idle
  compaction, mid-turn summarization, supersede stale reads / elide uneventful results.
- **Per-workspace settings** overriding the daemon-wide ones.
- **Reasoning removal** once T1 is answered.
- **More presets** (conservative, aggressive) behind `mode`.

## TODO(verify)

- **T1 — reasoning blocks.** Which Pi providers reject or mis-handle a history whose older assistant
  turns lost their `thinking` blocks (signed Anthropic thinking, OpenAI encrypted reasoning)? omp
  keeps blocks a provider still replays natively. Prove per provider before D4 changes.
- **T2 — real providers.** P1 used an OpenAI-compatible fake. Repeat P1 against Anthropic and an
  OpenAI Responses model with a real credential, including prompt-cache behavior after the edit.
- **T3 — fork and spill paths.** DONE (sprint 190/004): a fork's `figureSources` entry keeps the source's spill folder; delete and sweep share the rule.
- **T4 — old-client rendering** of a `compaction` row without `reason`/`summary`.
- **T5 — omp `shake.ts` full read.** DONE (sprint 190/001): `shake.ts` is ~1,650 lines with four stages and five region kinds (toolResult, toolExchange, block, prose, thinking); the planner and region scanner (tasks 002–003) are the bulk of the port. See the sprint 190/001 summary.
- **T6 — context usage after resume.** Confirm Pi's `get_session_stats` / `getContextUsage` reports
  the reduced size after the first post-shake response.
- ~~**T7 — live event for boundary entries.**~~ Done 2026-12-14 (§ Ground truth, P3): drafts reach
  RPC clients as `entry_appended`, before the turn's `turn_end`; no session-file read needed.
- **T8 — prompt-cache cost.** Measure the extra uncached tokens of the first request after an
  automatic shake on Anthropic and OpenAI.
- ~~**T9 — exercise the threshold interplay.**~~ Done 2026-12-14 (§ Ground truth, P2).
- ~~**T10 — cancelled threshold compactions.**~~ Done 2026-12-14 (§ Ground truth, P4): a cancel
  emits `compaction_start` + `compaction_end {aborted: true}` (no result, no error), repeated at
  every check; the daemon drops them using the extension's `setStatus` marker (§ Automatic
  maintenance).
- ~~**T11 — summary at `agent_settled`.**~~ Done 2026-12-14 (§ Ground truth, P5): starts cleanly as a
  `manual` compaction, prompts are refused while it runs, and it shows as a normal compaction row;
  `null` context usage must skip the summary.

## Acceptance criteria

1. On an idle agent with large old tool results, `agent_shake_request` answers `shaken` with
   `estimatedTokensAfter < tokensBefore`, writes one spill file and `context_edit` entries, and
   leaves every original session-file line unchanged.
2. The next prompt resumes the agent, and the provider request contains the placeholders instead of
   the elided content, with every tool call still paired to its result (P1 shape, automated in a
   server test with a fake provider).
3. Reading the path named in a placeholder returns the original text of that region.
4. The newest user message, latest assistant reply and protected tail are byte-identical in the
   provider request before and after the shake.
5. A shake while running or compacting is refused `busy` and writes nothing.
6. A shake with nothing eligible answers `nothing_to_shake` and writes nothing.
7. A second shake never re-shakes placeholders.
8. The divider row appears live and again after a daemon restart (hydration).
9. A fork made after a shake keeps the reduced context; deleting the source agent does not break
   the fork's placeholders.
10. The Shake button and `/shake` are hidden when `contextShake` is not advertised.
11. With Auto-Compact on and the default method order, the first completed turn at or above the
    trigger writes `context_edit` entries and a `pi-studio-shake` marker, and the "(auto)" divider
    appears live; no summary follows when the shake got under the recovery band.
12. When shake cannot reach the recovery band, exactly one summary runs after the run settles.
13. With "Summarize only", no shake happens and one summary runs at the trigger.
14. With Auto-Compact off, no automatic shake or summary happens, no "canceled" divider appears,
    and a request rejected as too long still recovers through Pi's overflow compaction.
15. A trigger set by percentage or token limit is honoured both below Pi's own point (earlier
    maintenance) and above it (Pi's threshold compaction is held back until Pi Studio's trigger).
16. A setting changed in the Context category applies at the next turn of an agent that is already
    running, without restarting its Pi process, and other open windows show the new value.
17. The Context category is hidden without `contextSettings`.
