# External-client fixtures — changelog

Breaking changes to any fixture's shape require a `formatVersion` bump in `manifest.json` and a
dated entry here naming the file(s) and the migration. See `README.md` § Compatibility rule.

## formatVersion 1 — 2026-11-13

Initial release of the fixture directory (pi-studio 0.0.115): handshake, liveness, agent list and
lifecycle, `agent_stream` event variants, timeline paging/reset, session stats, interrupt,
`rpc_error`, the `agent_ui_*` extension-UI family and the `GET /api/health` response. No migration.

## Additive — 2026-11-13 (formatVersion stays 1)

Stage 2 fixtures, gated by `requiresFeature: "daemonObservability"` (pi-studio 0.0.115):
`daemon_status_request`/`_response`, `daemon_status_subscribe_request`/`_response`,
`daemon_status_unsubscribe_request`/`_response`, `daemon_status_update`,
`daemon_logs_subscribe_request`/`_response`, `daemon_logs_unsubscribe_request`/`_response` and
`daemon_log_lines`. New files only; no existing fixture changed, no migration.

## Additive — 2026-11-14 (formatVersion stays 1)

`hello.platform.json` (pi-studio 0.0.118): a `hello` variant carrying the new optional
`platform` string. New file only; no existing fixture changed, no migration. `daemon_status`
client entries may now also carry `platform` — a field present only when the client sent one, so
the existing `daemon_status_*` fixtures are unchanged.

## Additive — 2026-11-14 (formatVersion stays 1)

File-transfer and terminal fixtures (pi-studio 0.0.118): `file_download_token_request`/`_response`,
`file_download_request`/`_response`, `file_upload_request`/`_response`, `file_upload_complete`
(`requiresFeature: "fileTransferAck"`, as is the upload request, which now shows `ack: true`),
`create_terminal_request`/`_response`, `subscribe_terminal_request`/`_response`,
`list_terminals_request`/`_response`, `rename_terminal_request`/`_response`,
`capture_terminal_request`/`_response`, `kill_terminal_request`/`_response` and `terminals_update`.
New files only; no existing fixture changed, no migration. The binary frames are fixtured separately
(next entry).

## Additive — 2026-11-14, binary frames (`binary/`, its own formatVersion 1)

`binary/` (pi-studio 0.0.118): `manifest.json` (`formatVersion` 1, independent of the JSON
manifest's) plus nine frame fixtures — file transfer `Begin`/`Chunk`/`End`/`Error` and terminal
`Output`/`Input`/`Resize`/`Snapshot`/`Restore` — each a complete frame as `hex` with its `decoded`
form. New files in a new subdirectory only: `manifest.json`, its `formatVersion` and every JSON
fixture are untouched, no migration. A consumer that vendors this directory wholesale needs no
change; one that lists top-level `*.json` against `manifest.json` is unaffected because the new
files are not top-level.

## formatVersion 2 — 2026-11-15

Breaking (pi-studio 0.0.119, `requiresFeature: "fileDownloadRanges"`): a download is requested by
path, answered before it streams, and announces the file's size. Decided with the project owner
(`swe/features/desktop-client-protocol-followups-2.md` D1, D4, D7); no compatibility release.

- `file_download_token_request.json` and `file_download_token_response.json` are **removed**. The
  token authorised nothing: both requests travel on the same authenticated socket. Migration: drop
  the token round trip.
- `file_download_request.json`: the required `token` field is replaced by a required `path`. Optional
  `stream` is unchanged; `offset` and `length` (a byte range) are new and optional. Migration:
  send `{ path, stream? }`.
- `file_download_response.json`: sent **before** the binary frames instead of after the `End` frame,
  and an accepted reply now carries `totalBytes`, `mtimeMs`, `offset` and `length`. Errors are now
  `missing_path`, `not_found`, `not_a_file`, `unreadable`, `invalid_stream`, `invalid_range`,
  `range_not_satisfiable`; `invalid_or_expired_token` and `connection_closed` are gone, and a read
  failure arrives as an `Error` binary frame. Migration: read the response first, then expect
  `length` bytes of `Chunk` frames and one `End` (or `Error`).

An older daemon (no `fileDownloadRanges` flag) still speaks the formatVersion 1 shapes; check
`server_info.features.fileDownloadRanges` before choosing. The binary `Begin` metadata also gains the
optional `mtimeMs`, `offset` and `length` (additive; the binary fixtures and their `formatVersion`
are unchanged).

## Additive — 2026-11-15 (formatVersion stays 2; binary `formatVersion` stays 1)

Download shapes added by pi-studio 0.0.119 (`requiresFeature: "fileDownloadRanges"`). New files
only; no existing leaf path changed type or disappeared, no migration:

- `file_download_request.range.json`: a request carrying `offset`, `length` and `ifUnchanged`
  (`{size, mtimeMs}`), answered by `file_download_response.json`.
- `file_download_response.rejected.json`: an `ok: false` reply (`error: "not_found"` shown).
- `file_download_cancel_request.json` and `file_download_cancel_response.json`: the cancel exchange.
  The response fixtures the `ok: false`, `error: "not_found"` outcome (a cancel for a stream with no
  download running), the one a test can produce every run. The `ok: true` outcome, for a download
  still in flight, is described in the file but not fixtured.
- `binary/file_transfer.begin.download.json`: a download `Begin` whose metadata carries `totalBytes`,
  `mtimeMs`, `offset` and `length`. It is a second `Begin` fixture next to the unchanged
  `file_transfer.begin.json`; the binary directory now holds ten fixtures.

`file_download_response.json` only had its `description` refreshed (errors `stream_in_use`, `changed`,
`no_free_stream`; `changed` also carries `totalBytes` and `mtimeMs`) and `/message/offset` and
`/message/length` added to its `volatile` list, because the ranged request is answered by it too.
Its leaf paths and types are unchanged.

## Additive — 2026-11-15 (formatVersion stays 2)

`hello.agentStreams.json` (pi-studio 0.0.119, `requiresFeature: "agentStreamsMode"`): a `hello`
variant carrying the new optional `agentStreams` string (`"none"` shown; `"all"` is the default and
any other value reads as `"all"`). New file only; no existing fixture changed, no migration.
`daemon_status` client entries may now also carry `agentStreams`, present only when the mode is not
`"all"`, so the existing `daemon_status_*` fixtures are unchanged. A daemon without the feature
flag ignores the field and sends every `agent_stream` frame.

## Additive — 2026-11-15 (top-level formatVersion unchanged)

New subdirectory `relay/` (pi-studio 0.0.121) with its own `manifest.json`, `formatVersion` 1:
fixed-key fixtures for relay protocol 2 — `keys.json` (test material), the six control frames and
the legacy `relay_register` frame, `close-codes.json`, and the channel `hello`, `ready` and
text/binary messages in both directions. New files only; no top-level or `binary/` fixture changed,
no migration.

## Additive — 2026-11-23 (formatVersion stays 2)

`health.json` (daemon self-update, `swe/features/self-update.md`): the `GET /api/health` body gains
`version`, the daemon's package version (a string; listed in `volatile` as `/body/version`, its
presence and type are the contract). `status` is unchanged, so every existing reader (the Docker
HEALTHCHECK, the CLI's probe, the desktop) keeps working. No existing leaf changed type or
disappeared, no migration. A daemon built before this change answers only `{ "status": "ok" }`.

## Additive — 2026-11-25 (formatVersion stays 2)

Create and send (pi-studio 0.0.134, no feature flag): `create_agent_request.json` and
`create_agent_response.json`, `send_agent_prompt.json` and `agent_prompt_response.json`. New files
only; no existing fixture changed a leaf path or type, so the fixture change is additive and
`formatVersion` stays 2. The rest of this entry is a **behaviour change that is breaking for any
client that waited on the answer**; there is no compatibility path and no flag, so a client written
for an older daemon must change:

- Both answers now mean **accepted**, not "the turn finished". `create_agent_response` and
  `agent_prompt_response` arrive as soon as the agent exists (create) or the prompt is accepted
  (send), before any `agent_stream` frame of the turn. A refusal (unknown or archived agent,
  `busy`, invalid request) is still an `rpc_error` and means nothing was started.
- `agent_prompt_response` is `{ payload: { agentId } }` and carries **no `status`**; the old
  literal `status: "idle"` is gone. Do not read the turn's result from the answer.
- The outcome is the turn's `agent_stream` rows (a failure ends in a `turn_failed` row with the
  reason) plus **exactly one** `agent_update` with `status` `idle` or `error`. A slash command an
  extension handles inline has no `turn_*` rows; its `agent_update` `idle` is the end signal. One
  turn runs per agent at a time, so the next such `agent_update` after an accepted send belongs to
  that send. A client that needs the end of a turn waits for that `agent_update`.
- `rpc_error.json` only had its `description` refreshed: `code` is an **open string** (today
  `unknown_message_type`, `handler_error` and `shutting_down`), so a client must treat a code it
  does not know as a generic failure. No leaf changed.

## Additive — 2026-11-25, `too_many_requests` (formatVersion stays 2)

`rpc_error.json` only had its `description` refreshed: `code` gains the value `too_many_requests`
(a session may have 64 requests in flight; the 65th is refused and nothing ran). `code` is an open
string, so a client that already treats a code it does not know as a generic failure needs no
change. No leaf changed, no migration.

## formatVersion 3 — 2026-12-07

Breaking (pi-studio 0.0.141, no feature flag): an agent's `agent_stream` frames go only to the
sessions that subscribed to the agent. Decided with the project owner
(`swe/features/daemon-performance.md` Part B); no compatibility release.

- `hello.agentStreams.json` is **removed**: `hello.agentStreams` (`"all"`/`"none"`), the
  `server_info.features.agentStreamsMode` flag and the `agentStreams` member of a `daemon_status`
  client entry are gone. Every connection now starts with `"none"`: it receives no `agent_stream`
  frame until it subscribes. A client that sent `agentStreams: "none"` needs no change (a field the
  daemon does not know is ignored); one that relied on the default `"all"` must subscribe.
- New files (`requiresFeature: null`): `agent_stream_subscribe_request.json`
  (`agentId`, `limit?` 0–500, `known?: {timelineId, seqEnd}`) answered by
  `agent_stream_subscribe_response.json` (a page: `ok: true`, `timelineId`, `items` oldest first,
  `seqStart`, `seqEnd` (`null` for an empty timeline), `hasOlder`),
  `agent_stream_subscribe_response.unchanged.json` (`known` matched: no `items`) and
  `agent_stream_subscribe_response.refused.json` (`ok: false`, `error` `not_found` or
  `too_many_subscriptions`: an answer, never an `rpc_error`); `agent_stream_unsubscribe_request.json`
  answered by `agent_stream_unsubscribe_response.json`. These are flat messages (no `payload`).
  Migration: send `agent_stream_subscribe_request` for each agent whose stream you show; frames of
  the agent that follow the answer have a `seq` above its `seqEnd`; subscribe again with the
  remembered `known` after reconnecting (a new session starts with no subscription) and without
  `known` after `agent_timeline_reset`.
- `fetch_agent_timeline_response.json` gains required `timelineId` (`""` when the agent has no
  timeline) and `hasOlder`. Migration: none for a reader that ignores unknown fields.

Behaviour changes in the same release (no fixture leaf changed for them):

- `agent_stream` frames reach only subscribers of the agent; `agent_update`, `agent_ui_*`,
  `agent_timeline_reset` and the other broadcasts are unchanged.
- Consecutive `assistant_message` text chunks of one message (and consecutive `reasoning` chunks)
  are batched for up to 40 ms into one frame with the joined text; a frame for the same row still
  arrives in order with a higher `seq`.
- An `assistant_message` with `final: true` may now carry `text` (the last held chunks) instead of
  being an empty close marker; a client must append its text before treating the message as closed.

## Additive — 2026-12-07 (formatVersion stays 3)

`list_agents_response.json` (pi-studio 0.0.141): each agent entry gains `hasHistory` (boolean): `true`
when a prompt was accepted for the agent (the record's `lastUserMessageAt`) or the record has a
persistence handle, `false` for a draft that never ran. A client no longer needs to fetch an
agent's timeline to know whether it has a conversation. No leaf removed or retyped, no migration.

## formatVersion 4 — 2026-12-08

**Breaking:** the `agent_stream` `tool_call` detail kinds `fetch` and `task` are removed. A tool that is not
one of Pi's built-ins (`bash`, `powershell`, `read`, `edit`, `write`, `grep`, `find`) now arrives as
`{"kind":"tool","name","arguments?","argumentsCut?","output?","images?","imagesOmitted?"}`.
Migration: treat an unknown `tool.kind` as the generic kind; read the tool's name from `tool.name`
(formerly `task.description`) and its arguments from `tool.arguments`. File:
`agent_stream.tool_call.tool.json` (new). Also additive in the same version: `agent_stream.custom_message.json`
(a `custom_message` stream event: `customType`, `text?`, `images?`).

## Additive — 2026-12-08 (formatVersion stays 4)

`agent_stream.tool_call.tool.details.json` (pi-studio 0.0.143): the `tool` detail kind of a completed call gains
`details` (the tool result's structured `details` as a JSON value, trimmed like `arguments`) and `detailsCut`
(`ArgumentsCut[]`, JSON Pointers into `details`). Both are absent on a start or partial event. New file only; no
existing fixture changed, no migration.

## Additive — 2026-12-08 (formatVersion stays 4)

`agent_stream.custom_message.details.json` (pi-studio 0.0.147): a `custom_message` event gains `details` (the
message's structured `details` as a JSON value, trimmed like tool `details`) and `detailsCut` (`ArgumentsCut[]`,
JSON Pointers into `details`). Both are absent when the message has no `details` (or nothing was cut).
`agent_stream.custom_message.json` is unchanged. New file only; no migration.

## formatVersion 5 — 2026-12-14

**Breaking:** `agent_timeline_reset.json` is removed. Fork no longer rewinds a session in place, so the daemon
never sends `agent_timeline_reset`; `status.server_info.json` no longer lists the `forkTimelineSync` feature flag. `agent_fork_request` creates a new
idle agent instead: `agent_fork_response.payload` gains `agent` (the new agent's `list_agents_response` entry) and
`images`, and the daemon advertises `forkNewSession`. Migration: drop the handler for `agent_timeline_reset`; after a
fork, open the agent in `payload.agent` and use `payload.text` and `payload.images` as its draft; the source session
is unchanged.

## Additive — 2026-12-14 (formatVersion stays 5)

Context shake (pi-studio 0.3.32, `requiresFeature: "contextShake"`): `agent_shake_request.json` →
`agent_shake_response.json` (`payload.outcome` `shaken` or `nothing_to_shake`, `tokensBefore`, and on
`shaken` `shakeId`, `estimatedTokensAfter`, `regions`; refusals are `rpc_error`) and
`agent_stream.compaction.shake.json` (the existing `compaction` stream event gains optional `method`
`"shake"` or `"summary"` and `regions`; a shake carries no `summary`). New files only; no existing
fixture changed a leaf path or type, so no migration. A reader that ignores `method` shows a shake as
an ordinary compaction row. The daemon answers and emits all three (sprint 191, task 004): the Layer B
scenario and live-request checks cover them, so none carries a manifest `exception`.

## Additive — 2026-12-14 (formatVersion stays 5)

Context settings (pi-studio 0.3.32, `requiresFeature: "contextSettings"`): `context_settings_request.json`
and `context_settings_set_request.json` → `context_settings_response.json`
(`payload.compaction` `{enabled, methodOrder, thresholdPercent, thresholdTokens}`; an invalid set is
`rpc_error`), plus the `context_settings_update.json` broadcast (`compaction`, same shape). New files
only; no existing fixture changed, so no migration. The scenario and live-request checks cover all
four, so none carries a manifest `exception`.

## formatVersion 6 — 2026-12-23

Breaking: the relay is gone. The `relay/` subdirectory (relay protocol 2 control frames, close codes and
encrypted channel fixtures) is deleted. No message fixture changed. Migration: drop relay support; connect
to the daemon directly or through SSH. `daemon_status` client entries keep `transport: "direct" | "relay"`,
and the daemon only sends `"direct"`.
