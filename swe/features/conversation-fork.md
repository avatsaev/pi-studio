# Feature — Conversation Fork (Fork to a New Session)

> Part of: [../MAIN-SCOPE.md](../MAIN-SCOPE.md)
> Dependencies: `agent-providers.md` (provider contract, Pi adapter), `agent-sessions.md`
> (agent records, lazy resume), `timeline-streaming.md` (hydration on subscribe),
> `timeline-rendering.md` § Row treatments (user-message actions row), `composer-ui.md` and
> `composer-prompt-history.md` (draft store), `workspace-ui.md` (chat tabs), `timeline-figures.md`
> (per-agent figure folders), `websocket-protocol` architecture, `external-client-fixtures`
> architecture (breaking wire change procedure)
> Status: **built (sprint 188), live checks pending.** Replaces the in-place fork built in sprints 037 and
> 071-073 (2026-08-26/27). That design and its acceptance results are in git history.

## Purpose

"Fork from here" on a user message creates a **new, independent session** whose history is the
original conversation up to, but excluding, that message. The new session opens in a chat tab with
the selected message (text and images) in its composer, ready to edit and resend. The original
session is not changed in any way: not its history, not its process, not its composer.

Only conversation history is forked. Workspace files are never touched or reverted.

## Product decisions (2026-12-14, owner)

| # | Decision |
|---|----------|
| D1 | Fork **only** creates a new session. The in-place fork (rebinding the same agent to a truncated branch) is removed completely; there is one meaning of "fork". This reverses the 2026-08-31 non-goal "Preserving the abandoned branch as its own session". |
| D2 | The new session's title is `<source title> (Fork N)`. Naming is **nested**: forking "D18 simulations (Fork 1)" gives "D18 simulations (Fork 1) (Fork 1)". N is the next free number for that exact base, so names never repeat. |
| D3 | **No confirmation dialog.** The fork is non-destructive, so a click forks at once. The picker still appears when the clicked row cannot be matched to a Pi entry safely. |
| D4 | Fork stays unavailable while the source agent is running or compacting (same gate as today). |
| D5 | The composer of the new session is prefilled with the selected message's text and images. |

## Ground truth (verified against the repo and bundled Pi, 2026-12-14)

- **Pi's `fork` RPC rebinds the live process in place** (`agent-session-runtime.js` `fork()`): it
  runs `SessionManager.open(currentFile, customSessionDir, cwd).createBranchedSession(parentId)`,
  tears down the runtime and rebuilds it on the new file. It cannot produce a second session, so the
  new design does **not** call Pi's `fork` RPC.
- **The SDK can branch a session file without a process.** `SessionManager.open(path, sessionDir?,
  cwdOverride?)` + `createBranchedSession(leafId)` writes a new JSONL (header with
  `parentSession: <source file>`) holding the root-to-leaf path plus its labels, and returns the new
  path. It writes the file only when the branch "has a conversation"; otherwise it returns a path
  that does not exist yet. `appendSessionInfo(name)` sets the session name.
- **`position: "before"`**: the branch ends at the selected entry's `parentId`. A `null` parent, or
  a branch with no conversation (only header/model/thinking entries before the first user message),
  is the "fork from the first message" case; Pi handles it with `newSession({parentSession})`.
- **Entry ids vs. timeline ids are disjoint.** `agent_fork_messages_request` lists Pi entry ids of
  the active branch's user messages in order; the workbench matches a clicked row by ordinal plus
  normalized text (`fork-correlation.ts`). This stays.
- **`import_agent_session` already creates an agent from a session file** (`session-operations.ts`
  `handleImport`), but spawns a process at once and copies no title, config or labels. The fork
  handler borrows its record shape, not its spawn.
- **An agent record with a `persistence.nativeHandle` and no attached session is a normal state**
  (the idle reaper produces it); the next prompt resumes from the handle and the first subscribe
  hydrates its timeline from the file (`hydrateTimeline`).
- **The workbench only learns about agents at connect** (`use-session-restore.ts` `restoreAgents`);
  `applyAgentUpdate` ignores unknown agent ids. Other windows therefore do not see a session created
  elsewhere until they reconnect. This is today's behavior for any new chat and is not changed here.
- **`agent_timeline_reset` has exactly one producer: the in-place fork** (`slash-command-operations.ts`
  `handleFork`). Its consumers are the client SDK's `AgentStreamHub` (`agent-stream.ts`), the scripted
  test daemon, the agent-todos reconcile hook and the external-client fixture scenario.
- **Known bug, fixed by this feature:** `use-fork-action.ts` and `useForkMenu` swallow a failing
  `forkMessages()` with `console.error` only, so a failed click does nothing visible.

## Public contract

### `agent_fork_request` (changed, breaking)

Request unchanged: `{agentId, entryId}`.

Response:

```ts
{ type: "agent_fork_response", requestId,
  payload: {
    agent: ListAgentsEntry,               // same shape as list_agents_response.agents[] for the NEW agent
    text: string,                          // the selected message's text ("" for an image-only message)
    images?: { mimeType: string; data: string }[]   // the selected message's images, base64
  } }
```

- `cancelled` is removed (no extension hook runs; see § Behavior). Removing a field breaks the
  append-only rule deliberately, per the owner's "no backward compatibility" direction
  (2026-11-22): edit the external-client fixtures in the same commit, bump `formatVersion`, add a
  dated `CHANGELOG.md` entry (`swe/architecture/external-client-fixtures.md`).
- Errors (`rpc_error`): `busy` (source running or compacting), `not_forkable` (source has no session
  file, e.g. a draft or a provider without fork support), `invalid_entry` (entry missing or not a
  user message on the active branch), and filesystem failures passed through.

### `agent_fork_messages_request` (unchanged wire, new source)

`{agentId}` → `{payload: {messages: [{entryId, text}]}}`. Now answered **from the session file**
through the provider, so a source agent whose process was reaped is not respawned just to list
messages.

### Removed

- The `agent_timeline_reset` broadcast, its SDK handling (`AgentStreamHub` reset path, the
  `pistudio-client.ts` doc note), the scripted daemon's fork reply, the fixture scenario step, the
  agent-todos `onTimelineReset` hook, and `AgentTimelineStore.reset` if nothing else calls it.
- Feature flag `forkTimelineSync` (+ its COMPAT entry and test expectation). Replaced by
  **`forkNewSession`**: the workbench offers fork only when the daemon advertises it, because a
  daemon with the old in-place fork would rewrite the source session.
- Workbench: the confirm step of `ForkDialog`, `fork-result.ts`'s prefill-into-source path and the
  in-place success handling.
- `agent_clone_request` and other Pi rebind RPCs are untouched (no UI uses them).

### Provider contract (daemon-internal)

```ts
// provider-contract.ts, optional on AgentClient
forkSession?(source: PersistenceHandle, entryId: string, opts: { cwd: string; title: string })
  : Promise<{ handle: PersistenceHandle | null; text: string; images: ImageInput[] }>
forkMessages?(source: PersistenceHandle): Promise<{ entryId: string; text: string }[]>
```

`handle: null` means the branch holds no conversation (fork from the first message): the new agent
starts empty. Provider isolation holds: the SDK calls live in `providers/pi/`; the mock provider
implements both against its in-memory script so the dev daemon can fork.

## Behavior & algorithms

### Daemon: `handleFork` (rewritten)

```
handleFork({agentId, entryId}):
  source = manager.get(agentId) or rpc_error not_found
  runExclusive(agentId, "session"):                        # existing per-agent lock
    if source.status in {running, compacting, initializing}: rpc_error busy
    client = resolveClient(source.provider)
    if not client.forkSession or not source.persistence?.nativeHandle: rpc_error not_forkable
    title = nextForkTitle(displayTitle(source))            # under the daemon-wide fork lock, below
    {handle, text, images} = client.forkSession(source.persistence, entryId,
                                                {cwd: source.cwd, title})
    record = {
      id: randomUUID(), provider: source.provider, cwd: source.cwd,
      title, labels: source.labels without "title",
      config: source.config,                                # model, thinking, mode, extra, ...
      lastStatus: "idle", createdAt: now, updatedAt: now,
      persistence: handle ?? undefined,                     # undefined: starts as an empty session
    }
    manager.add(record)                                     # no process spawned (lazy resume)
    broadcastAll(agent_update {agentId: record.id, status: "idle", title})
    return {agent: listEntry(record), text, images}
```

- **No process is spawned**, neither for the source nor for the fork (root AGENTS.md invariant 10).
  The fork resumes on its first prompt; its timeline hydrates from the branch file on first
  subscribe, through the existing paths.
- The source agent's record, process, timeline store and todos are not read for writing at all.

### Pi provider: `forkSession`

```
forkSession(source, entryId, {cwd, title}):
  file = source.nativeHandle
  sm = SessionManager.open(file, dirname(file), cwd)       # branch lands next to the source file
  entry = sm.getEntry(entryId)
  if entry is not a user message on sm.getBranch(): throw invalid_entry
  text, images = content of entry.message                  # text parts joined; image parts as {mimeType, data}
  leaf = entry.parentId
  if leaf is null or branch(leaf) has no user/assistant message:
      return {handle: null, text, images}
  newFile = sm.createBranchedSession(leaf)
  sm.appendSessionInfo(title)                              # Pi's own /resume list shows the fork title
  return {handle: {provider: "pi", nativeHandle: newFile, ...}, text, images}
```

- Mirrors Pi's own `fork()` file logic, minus the process teardown. Writing the branch next to the
  source file keeps it in whatever session directory `PI_STUDIO_PI_HOME` /
  `agents.providers.pi.env` selected.
- Pi extensions' `session_before_fork` handlers do **not** run: no Pi process forks. That hook exists
  to guard an in-place rebind (Pi's `git-checkpoint` example restores files there), which is exactly
  what this feature must not do.

### Pi provider: `forkMessages`

`SessionManager.open(file).getBranch()` filtered to user messages, in order, mapped to
`{entryId, text}`: the same list Pi's `getUserMessagesForForking()` builds in memory. Safe because
fork is offered only while the agent is idle, when Pi has flushed every entry.

### Title: `nextForkTitle(base)`

```
displayTitle(record) = record.labels.title ?? record.title ?? basename(record.cwd)
nextForkTitle(base):
  pattern = exact(base) + " (Fork " + integer + ")"       # whole title, base escaped literally
  used = { n | some agent record (archived included) has title matching pattern }
  return base + " (Fork " + (max(used) + 1, or 1 when none) + ")"
```

- Nested (D2): `base` is the source's full display title, suffixes included.
- "Next free" is `max + 1`, so numbers keep increasing and a deleted fork's number is not reused
  while a higher one exists.
- Computed and the record added under one **daemon-wide** fork lock, so two concurrent forks of the
  same source never get the same number.

### Workbench

- **Affordance** (`UserRow.tsx` "Fork from here", `GitFork`): shown on confirmed user rows when
  `server_info.features.forkNewSession` is set, the session has an `agentId`, and the agent is not
  `running`/compacting (`fork-gate.ts`, D4).
- **Click** → `forkMessages()` fresh → `correlateForkTarget` (ordinal + normalized text, unchanged).
  Match → `fork(entryId)` immediately (D3). No match → the picker opens; picking a message forks it
  immediately. The session ⋮ "Fork from…" item opens the same picker.
- **Pending**: one fork in flight per source agent (`fork-store`); the clicked row's button shows a
  spinner and other fork buttons of that session are disabled until the answer.
- **On success**:
  1. `sessionStore.hydrate(...)` from `payload.agent` (same mapping as `restoreAgents`), so the
     session list shows it under the source's workspace group (`cwd`).
  2. `openChatTab(entry)` in the source tab's pane, activated.
  3. Set the new session's draft text to `payload.text` and its images to `payload.images` (via
     `pendingImageOf`); the new session has no draft to clobber. Focus its composer.
  4. The source tab is not touched.
- **On failure** (`forkMessages()` or `fork()`): toast the mapped message, the button returns to
  idle, retry allowed. This replaces the silent `console.error`.

## Data & persistence touchpoints

- New Pi session file next to the source's, with `parentSession` pointing at the source file and a
  `session_info` entry holding the fork title.
- New agent record `agents/<sanitized-cwd>/<newId>.json` with copied `config` and labels and the new
  `persistence` handle (absent for a first-message fork).
- Figures: history rows copied into the branch still reference the source agent's
  `figures/<sourceAgentId>/` files; the fork record's `figureSources` keeps that folder alive.
- No workbench persistence beyond the draft store (the prefill is persisted like any draft).

## Error handling & edge cases

| Condition | Expected behavior |
|-----------|-------------------|
| Fork from the first user message | New agent with no history (`persistence` absent); composer prefilled; title numbered as usual |
| Source never saved (no session file yet) | `not_forkable` → toast "This session has nothing to fork yet" |
| Source agent's process was reaped (idle timeout) | Works without spawning: both RPCs read the file |
| Source archived | Fork not offered (archived sessions have no live tab affordance); a raced RPC works off the file |
| Source running/compacting | Button hidden; raced RPC → `busy` → toast |
| Concurrent forks of one source from two windows | Both succeed with distinct numbers (daemon-wide lock) |
| Entry id stale (source changed between list and fork) | `invalid_entry` → toast, picker can be reopened |
| Image-only message | Text correlation fails → picker; prefill has empty text plus the images |
| Selected message was a steer delivered mid-turn | It is a user entry on the branch like any other; fork works |
| Title collision with a user-named session "X (Fork 3)" | Counted as used; the next fork is "X (Fork 4)" |
| Mock provider (dev daemon) | Fork creates a new mock agent with the scripted rows before the message |
| Other windows | They do not show the new session until they reconnect (existing behavior for any new agent); its `agent_update` is ignored there |
| Relay / SSH daemons | Same RPCs; all file work stays on the daemon host |
| Deleting the source later | The fork keeps working (own file and record); the source's figures folder stays while the fork lists it in `figureSources` |

## Implementation notes (found while building, sprint 188)

- `forkMessages` lists image-only messages too (text `''`); this differs from Pi's
  `getUserMessagesForForking()`, which skips them. The picker therefore shows them.
- A first-message fork returns `handle: null`; the new agent has no `persistence` and, with no
  session id, resumes as an empty session.
- Fork takes **no claim on the source session**: the handler only checks `busy` beforehand, because
  two concurrent forks of one source must both succeed. The daemon-wide fork lock serializes title
  numbering and record creation.
- `RpcError` (`ws/router.ts`) lets a handler answer `rpc_error` with a specific code: `not_found`,
  `busy`, `not_forkable`, `invalid_entry`. The provider throws `ForkError` (code `invalid_entry`).
- The Pi work runs in the session-file worker (`providers/pi/session-fork.ts`, request kinds `fork`
  and `fork_messages`); the daemon list entry comes from the shared `agent-list-entry.ts`.
- `agentListEntrySchema` is keyed by `agentId`; the fork payload carries `agent` (required) and
  optional `images`.
- Figure folders: a fork's record lists `figureSources` (the source's own sources plus the source id);
  see `timeline-figures.md` (P1 and the Fork edge-case row).

## Non-goals

- Reverting or checkpointing workspace files (still an extension concern).
- An in-place rewind of the current session (removed by D1).
- Live sidebar sync of agents created in another window (separate, general gap).
- Session-tree navigation (`session-tree-navigation.md`) is unaffected.

## Acceptance criteria

- [x] Forking from the 3rd user message of a 5-message session opens a new tab whose transcript holds
      exactly messages 1–2 and their replies; its composer holds message 3's text and images.
- [x] The original session's transcript, composer, title and status are byte-for-byte unchanged, and
      its next prompt continues its full history (real Pi: it still remembers a fact from message 4).
- [x] The fork's first prompt runs with the source's model and thinking level, and the agent does not
      remember anything from message 3 onward (real Pi).
- [x] Titles: forking "D18 simulations" twice gives "D18 simulations (Fork 1)" and "(Fork 2)";
      forking "D18 simulations (Fork 1)" gives "D18 simulations (Fork 1) (Fork 1)"; two concurrent
      forks never share a number (daemon unit test).
- [x] The new session appears in the session list under the same workspace group, survives a daemon
      restart and a window reload, and shows the fork title in Pi's own `/resume` list.
- [x] No Pi process is spawned by `agent_fork_request` or `agent_fork_messages_request` for a reaped
      source (daemon test asserting no spawn).
- [x] Fork from the first user message yields an empty session with the prefilled composer.
- [ ] A failing `forkMessages()` or `fork()` shows a toast; nothing fails silently.
- [x] No fork UI against a daemon that does not advertise `forkNewSession`.
- [x] `agent_timeline_reset` and `forkTimelineSync` no longer exist in code; the external-client
      fixtures are updated with a `formatVersion` bump and a dated `CHANGELOG.md` entry.
- [ ] Verified on a direct connection and over the relay.

## TODO(verify)

- [x] **Figures across a fork.** Answered while planning (2026-12-14): rows hold absolute paths into
      `figures/<sourceAgentId>/` (`figure-details.ts`), and deleting an agent removes that folder.
      Decision: a record gains `figureSources`, and a figures folder is kept while any record names it
      (s188/t003).
- [x] A record with a `persistence` handle and no session resumes through `resumeSession`, and Pi
      restores model and thinking level from the branch's own entries, so a source that changed model
      after the fork point forks with the model active at the fork point (s188/t004).
- [x] `SessionManager.open` rewrites the source only when its header version is below 3; Pi 1.9.1
      writes v3, so forking leaves the source bytes unchanged (asserted by a test; s188/t002).
- [x] `appendSessionInfo` after `createBranchedSession` writes the new file, not the source (s188/t002).
- [x] `desktop/` (Rust) consumes no fork fixture or `agent_timeline_reset`, and `MIN_CLI_VERSION` needs
      no bump: the `forkNewSession` flag gates the UI (checked while planning, 2026-12-14).

## Live check (2026-12-14)

Throwaway daemon with real Pi (litellm `azure_ai/gpt-6.1-sol`, throwaway `PI_STUDIO_PI_HOME` holding only `api_key`
entries) and the web client on a direct connection. A 5-message session (message 3 carried an image); "Fork from
here" on message 3 opened a new tab with messages 1–2, the composer filled with message 3's text and its image, and
the title "… (Fork 1)". The fork answered "UNKNOWN" for facts from messages 4–5, the original still answered
"4417 and OTTER". A second fork gave "(Fork 2)", a fork of that from the first message gave "(Fork 2) (Fork 1)" with an
empty transcript and the composer filled. The on-disk session files carry `parentSession` and the numbered `session_info`
name. After a daemon restart and a page reload all four sessions were listed. The fork's first prompt ran with the
source's model and thinking level (the picker shows a generic "Thinking" label until the session starts).
**Not checked live:** the relay path, deleting the source to see fork figures survive (unit-tested in
`agent-manager.test.ts`), and the toast on a failed `forkMessages()` / `fork()` (unit-tested).
