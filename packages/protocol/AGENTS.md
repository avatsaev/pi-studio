# `@av-pi-studio/protocol` — AGENTS.md

Shared wire schemas, binary frame codecs, and capability flags.
This package is the **single source of truth for everything that crosses the WebSocket**.

---

## Purpose

`protocol` is a **zero-runtime-workspace-dep** library consumed by every other package in the
monorepo — including future browser and React Native clients. It must stay dependency-free except
for `zod`. Never import from another `@av-pi-studio/*` package here.

---

## Source layout

```
src/
  index.ts                                Public barrel — re-exports everything below.
  messages.ts                             All JSON wire schemas (Zod) + top-level envelope union.
  client-capabilities.ts                  CLIENT_CAPS / SERVER_FEATURES flags + supports() helper.
  provider-manifest.ts                    Provider manifest types (UI scaffolding).
  endpoint.ts                             Daemon endpoint / host string parser.
  validation.ts                           Shared base primitives: uuidSchema, isoTimestampSchema, COMPAT().
  ansi.ts                                 `stripAnsi(text)`: removes CSI/OSC escape sequences (the daemon applies it to extension text; shared so every client can).
  source-detect.ts                        Pure skill-install-source classifier (`detectSkillSource`), shared client/daemon.
  source-detect.test.ts
  figure-details.ts                       `figureDetailsSchema`: `details.figure` of a completed `show_figure` call (timeline-figures P5); written by the daemon's built-in extension, read by the workbench.
  figure-details.test.ts
  mcp-servers.ts                          Zod mirror of Pi's `mcp.json` entry shape (`mcpServerNameSchema`, `mcpServerEntrySchema`, `mcpConfigFileSchema`, `mcpCollisionKey`, `MCP_EXPOSURES` and the alias, issue helpers); shared by the daemon and the workbench.
  mcp-servers.test.ts                     Mirror rules (transports, `type`, headers, `auth`, `oauth`, collisions).
  mcp-servers-wire.test.ts                MCP wire round trips + `tool_call.parentCallId` and the `mcpServers` flag.
  binary-frames/
    index.ts                              Re-exports both binary codecs + the slot allocator.
    terminal-stream-protocol.ts           Terminal binary frame codec (opcode+slot framing).
    terminal-stream-protocol.test.ts
    file-transfer-protocol.ts             File download/upload binary frame codec.
    file-transfer-protocol.test.ts
    slots.ts                              Shared 0–255 slot/stream id allocation for both codecs.
    slots.test.ts
  messages.envelopes.test.ts              Envelope round-trip tests.
  client-capabilities.test.ts
  daemon-update.test.ts                   `daemon_update_*` round trips, closed `state.kind`, feature flag.
  endpoint.test.ts
  harness.test.ts
  provider-manifest.test.ts
  session-messages.test.ts
  validation.test.ts
  external-fixtures.test.ts               Layer A of the external-client fixture contract test (sprint-083).
  external-binary-fixtures.test.ts        Round-trips the ten binary-frame fixtures in fixtures/external-clients/binary/ through the real codecs (sprint-096, 097).
scripts/                                  Not compiled, not published.
  external-fixtures-support.ts            Loaders, JSON-pointer access, shape signatures, breaking-change guard, secret scan.
  update-fixture-signatures.ts            `npm run fixtures:update` — regenerates fixtures/external-clients/.signatures.json.
fixtures/external-clients/                Published external-client wire fixtures (see below).
  README.md  CHANGELOG.md  manifest.json  .signatures.json  <type>[.<variant>].json
```

---

## Key exports

### `messages.ts` — JSON wire protocol

| Export | Kind | Purpose |
|--------|------|---------|
| `clientTypeSchema` / `ClientType` | schema + type | `"mobile" \| "browser" \| "cli" \| "mcp"`. **Closed on purpose**: a 0.0.117 daemon rejects an unknown value, so a new kind of client connects as one of these and says what it is through `hello.platform` |
| `helloSchema` / `Hello`, `PLATFORM_MAX_LENGTH` (32) | Zod schema + type + const | Client→Server first frame (clientId, clientType, protocolVersion, capabilities, optional `platform`). `platform` is a free-form lowercase label (the desktop app sends `"desktop"` with `clientType: "browser"`); a non-string or over-long value is DROPPED via `.catch(undefined)` so the handshake still succeeds, and any daemon that predates it ignores it. `daemonClientInfoSchema` entries gain the optional `platform` too. The `agentStreams` field (sprint-098) is gone (sprint-166): the schema ignores an unknown `hello` field, and a connection receives `agent_stream` frames only for the agents it subscribed to (`agent_stream_subscribe_request`); `daemonClientInfoSchema` has no `agentStreams` either |
| `statusSchema` / `Status` | schema + type | Server→Client `server_info` wrapper after handshake |
| `serverInfoPayloadSchema` / `ServerInfoPayload` | schema + type | Payload inside `status` (serverId, hostname, version, `homeDir`, capabilities, features). `homeDir` is the **daemon host's** `os.homedir()` — the authoritative value a client expands a `~`-prefixed `cwd`/path against; optional only for daemons predating it, in which case a client leaves tilde paths unexpanded instead of guessing (a browser MUST NOT derive it: macOS `/Users/<me>` vs Linux `/home/<me>`) |
| `pingSchema` / `Ping` | schema + type | JSON liveness ping (Client→Server) |
| `pongSchema` / `Pong` | schema + type | JSON liveness pong (Server→Client) |
| `createAgentRequestSchema` / `CreateAgentRequest` | schema + type | Create-or-run-agent RPC request |
| `createAgentResponseSchema` / `CreateAgentResponse` | schema + type | Response with `agentId`. Contract: the answer means the request was **accepted**, not that the turn finished; the outcome arrives as `agent_stream` rows and one `agent_update` |
| `sendAgentPromptRequestSchema` / `SendAgentPromptRequest` | schema + type | `send_agent_prompt` — `agentId`, `prompt`, optional `clientMessageId`/`images` |
| `agentPromptResponseSchema` / `AgentPromptResponse` | schema + type | `agent_prompt_response` — `payload: {agentId}`, no `status`; same "accepted, not finished" contract as `create_agent_response` |
| `agentSessionConfigSchema` / `AgentSessionConfig` | schema + type | Provider/model/mode/run options |
| `agentUpdateSchema` | schema | Broadcast: agent status/title/labels changed |
| `agentStatusMessageSchema` | schema | Broadcast: bare agent status transition |
| `agentListSchema` | schema | Broadcast/response: agent listing |
| `agentDeletedSchema` | schema | Broadcast: agent hard-deleted |
| `agentArchivedSchema` | schema | Broadcast: agent archived (soft delete) |
| `agentStreamSchema` | schema | Live agent turn event; sent only to the sessions subscribed to its `agentId` (sprint-166) |
| `agentStreamEventSchema` / `AgentStreamEvent` | discriminated union | Turn events: user_message (optional `images`), `custom_message` (an extension's `pi.sendMessage` message with `display: true`: `customType`, optional markdown `text` with ANSI removed, optional `images`; `display: false` never goes on the wire; optional `details`, trimmed like a tool result's, and `detailsCut`), assistant_message (optional `final` — see below), reasoning (same optional `final`), tool_call, turn_started/completed/failed/canceled, error, `queue_update` (`steering[]`/`followUp[]` — pending steering/follow-up queue changed; optional `steeringIds[]`/`followUpIds[]` parallel to them: the `messageId` Pi Studio queued each entry under, `null` for strings it does not own), `user_message_retracted` (`messageId`; stored; a queued message was taken back or force-sent, so clients remove that row; feature `steeringControls`), `compaction` (sprint-074: one context compaction, upserted by `compactionId` — `phase` `started`/`completed`/`failed`/`canceled`; optional `reason` (`manual`/`threshold`/`overflow`), `tokensBefore`/`estimatedTokensAfter`/`summary` on `completed`, `error` on `failed`, `willRetry`; hydrated rows carry neither `reason` nor `estimatedTokensAfter`; optional `method` (`shake`/`summary`; absent = summary) and `regions` mark a context shake, which carries no `summary` — sprint-191; deliberately not `kind:"error"`) |
| `tool_call.partial` (optional `boolean`, sprint-058) | field on `agentStreamEventSchema`'s `tool_call` branch | `true` = ephemeral in-flight output snapshot: `tool.output` is the accumulated output so far, the event is sent to the agent's subscribers with no `seq`, never persisted, and superseded by the next event for the same `callId`. Absent/`false` = unchanged semantics. Producer: the Pi mapper's `tool_execution_update` → `tool_call` (`status: "running"`, `partial: true`), throttled by the server's `tool-output-coalescer.ts`. Consumers: the web client's `onToolCall` (live tail while `running`; `partial` is not copied onto the row) and the CLI, which suppresses partials in `attach`. `queue_update` is the other ephemeral kind; `agent_stream.seq` is optional for exactly this reason. Old clients ignore the field and merge `output` into the card body; old daemons never send it |
| `imageAttachmentSchema` / `ImageAttachment` | schema + type | User-message image attachment wire shape `{ mimeType?, data? }` (base64); provider adapters convert to their native prompt-image format |
| `toolCallDetailSchema` / `ToolCallDetail` | discriminated union | Tool detail normalized across providers: `shell`/`read`/`edit`/`write`/`search` for Pi's built-in tools, and `tool` for every other tool (`name`, `arguments?` as a trimmed JSON value, `argumentsCut?` — `argumentsCutSchema`/`ArgumentsCut`: JSON Pointer `path` plus `omittedBytes`/`omittedItems`/`omittedFields` — `output?`, `images?`, `imagesOmitted?`, `details?` the finished result's trimmed JSON `details`, `detailsCut?` its cuts). `fetch` and `task` were removed (fixtures `formatVersion` 4, `extension-tool-calls.md`) |
| `fetchAgentTimelineRequestSchema` | schema | Paged timeline fetch RPC |
| `fetchAgentTimelineResponseSchema` / `FetchAgentTimelineResponse` | schema + type | Paged timeline response (items, cursors, seq ranges, `timelineId`, `hasOlder`; sprint-166). `timelineId` identifies the store the sequence numbers belong to (`""` when the agent has no timeline); `hasOlder` is true when the timeline holds a row before the page's first |
| `agentStreamSubscribeRequestSchema` / `AgentStreamSubscribeRequest` | schema + type | `agent_stream_subscribe_request` `{ requestId?, agentId, limit?: int 0..500, known?: { timelineId, seqEnd: number \| null } }` (sprint-166). Registers the session for the agent's `agent_stream` frames and answers with the newest `limit` rows. Consts `AGENT_STREAM_SUBSCRIPTIONS_MAX` (64 per session), `AGENT_STREAM_SUBSCRIBE_LIMIT_MAX` (500) |
| `agentStreamSubscribeResponseSchema` / `AgentStreamSubscribeResponse` | `z.union` of three flat objects + type | `agent_stream_subscribe_response`: page `{ ok: true, agentId, timelineId, items, seqStart, seqEnd: number \| null, hasOlder }`; unchanged `{ ok: true, agentId, timelineId, seqEnd, unchanged: true }` (no `items`; answered only when `known` matches the timeline's id and last seq); refusal `{ ok: false, error: "not_found" \| "too_many_subscriptions" }` (`agentStreamSubscribeRefusalSchema`), a domain answer, never an `rpc_error`. The three share one `type`, so they are not a discriminated-union member: `sessionMessageSchema` is `z.union([sessionMessageUnionSchema, agentStreamSubscribeResponseSchema])` and a consumer reading `.optionsMap` uses `sessionMessageUnionSchema` |
| `agentStreamUnsubscribeRequestSchema` / `…ResponseSchema` | schemas + types | `agent_stream_unsubscribe_request` `{ requestId?, agentId }` → `agent_stream_unsubscribe_response` `{ ok: true }` (also when there was no subscription) |
| `agentPermissionRequestSchema` | schema | **Retired (sprint-086), unread** — Daemon→Client tool-call permission request |
| `agentPermissionResolvedSchema` | schema | Broadcast: a permission request was resolved (by any client) |
| `respondToPermissionRequestSchema` | schema | Client→Daemon permission response (dotted name `agent.permission.respond.request`) |
| `respondToPermissionResponseSchema` | schema | Response to the above |
| `rewindModeSchema` / `RewindMode` | schema + type | `"conversation" \| "files" \| "both"` |
| `agentRewindRequestSchema` / `AgentRewindRequest` | schema + type | `agent.rewind.request` — conversation/file time-travel |
| `agentRewindResponseSchema` / `AgentRewindResponse` | schema + type | Response, includes `truncatedAt` |

**`agent.rewind.*` schemas are retained but unread (sprint-071/task-001).** The daemon-side
`registerRewindHandler`/`rewind-rpc.ts` handler and `AgentTimelineStore.truncateBeforeMessage`
(its only caller) were deleted — `agent_fork_request` (fork into a new session) replaces conversation rewind
(`swe/features/conversation-fork.md`). The
three schemas above stay exported per this package's append-only rule; nothing in the daemon
registers a handler for `agent.rewind.request` anymore, so a client that still sends one gets
`unknown_message_type`. The `rewind` `SERVER_FEATURES` key was removed in the same task (see
`client-capabilities.ts` below) — it was never true (bootstrap advertised it while no handler
existed) and no client ever consumed it.

| `steerAgentRequestSchema` / `SteerAgentRequest` | schema + type | `steer_agent_request` — inject a message into a live turn (Pi `steer`); `agentId`, `message`, optional `images`/`clientMessageId` |
| `steerAgentResponseSchema` / `SteerAgentResponse` | schema + type | Response `{ agentId, ok }` (`ok:false` = no live turn) |
| `steerRetractRequestSchema` / `SteerRetractRequest` | schema + type | `steer_retract_request` (`steeringControls`) — `agentId`, `messageId`; takes a queued message back |
| `steerRetractResponseSchema` / `SteerRetractResponse` | schema + type | `{ agentId, ok, text?, images?, reason? }`; `ok:true` hands the text/images back, `ok:false` is `reason: "not_queued"` (the agent already took it) |
| `steerForceRequestSchema` / `SteerForceRequest` | schema + type | `steer_force_request` (`steeringControls`) — `agentId`, optional `messageId` (absent = the oldest message Pi Studio queued); cancels the running turn and sends it now |
| `steerForceResponseSchema` / `SteerForceResponse` | schema + type | `{ agentId, ok, reason?, text?, images? }`; `reason` is `not_queued`, `compacting`, `cancel_timeout` or `busy` (`busy` also hands the message back in `text`/`images`); outcomes are answers, not `rpc_error` |
| `followUpAgentRequestSchema` / `FollowUpAgentRequest` | schema + type | `follow_up_agent_request` — queue a message delivered after the agent stops (Pi `follow_up`) |
| `followUpAgentResponseSchema` / `FollowUpAgentResponse` | schema + type | Response `{ agentId, ok }` |
| `agentShakeRequestSchema` / `AgentShakeRequest`, `agentShakeResponseSchema` / `AgentShakeResponse`, `agentShakeOutcomeSchema` | schemas + types | Context shake (sprint-191, `SERVER_FEATURES.contextShake`): `agent_shake_request {agentId}` → `agent_shake_response.payload {outcome: "shaken" \| "nothing_to_shake", tokensBefore, shakeId?, estimatedTokensAfter?, regions?}`; the last three appear on `shaken` only. Refusals are `rpc_error` (`not_found`, `busy`, `unsupported`, `not_shakeable`, `cap_exceeded`). A shake is shown live as a `compaction` stream event with `method: "shake"` |
| `agentSessionStatsResponseSchema` / `AgentSessionStatsResponse` | schema + type | `/session` response payload — tokens/cost/contextUsage, plus optional `model` (sprint-042: back-filled server-side from runtime info when the provider's own stats omit it, so a poll-driven client has a self-correcting model source) |
| `agentCommandDescriptorSchema` / `AgentCommandDescriptor` | schema + type | Discoverable command entry (sprint-040): `name` (required) + optional `id`/`description`/`source` (`extension`\|`prompt`\|`skill`)/`scope` (`user`\|`project`\|`temporary`)/`path` |
| `agentListCommandsRequestSchema` / `AgentListCommandsRequest` | schema + type | `agent_list_commands_request` — surfaces Pi's `get_commands` (extension commands, prompt templates, skills) for a live session; `{ agentId }` |
| `agentListCommandsResponseSchema` / `AgentListCommandsResponse` | schema + type | Response `{ payload: { commands: AgentCommandDescriptor[] } }` |
| `extensionPacksListRequestSchema` / `ExtensionPacksListRequest` | schema + type | `extension_packs_list_request` (sprint-057) — `{}`, read curated-pack state |
| `extensionPacksListResponseSchema` / `ExtensionPacksListResponse` | schema + type | Response: `autoSync`, `selected: string[]`, `packs: ExtensionPackInfo[]`, optional `lastSync: { at, outcome }` (a persisted **summary**, never the full report) |
| `extensionPacksSetRequestSchema` / `ExtensionPacksSetRequest` | schema + type | `extension_packs_set_request` — optional `packs?: string[]`; **absent** is the manual-sync trigger (no persistence, ungated), **present** replaces the selection then syncs |
| `extensionPacksSetResponseSchema` / `ExtensionPacksSetResponse` | schema + type | List-response fields plus `ok: boolean`, optional `error` (domain failure, e.g. unknown slug — never `rpc_error`), optional `report: ExtensionSyncReport` (present only when `ok: true`) |
| `extensionsUpdateRequestSchema` / `ExtensionsUpdateRequest`, `extensionsUpdateResponseSchema` / `ExtensionsUpdateResponse` | schema + type | `extensions_update_request` — `{}`; the daemon runs `pi update --extensions` (every unpinned Pi package on its host) and answers once it has ended: list-response fields plus `ok`, optional `error` (the redacted reason; never `rpc_error`) |
| `extensionPackInfoSchema` / `ExtensionPackInfo`, `extensionEntryInfoSchema` / `ExtensionEntryInfo`, `extensionSyncReportSchema` / `ExtensionSyncReport` | schema + type | Nested shapes (the pack info optionally carries `prerequisites: prerequisiteStateSchema[]`; the sync report optionally carries `prerequisites: {id,state,reason?}[]`, which never change `outcome`; `state` is a plain string, `host`/`installing`/`ready`/`failed`/`off` today) for the pair above; `status`/`outcome`/`reason` fields are plain `z.string()`, never narrowed enums (`EntryStatus`/`SyncOutcome` exported as documentation-only TS unions) — an older client must still parse a status value a later daemon introduces |
| `providerAuthTypeSchema` / `ProviderAuthType` | schema + type | `"api_key" \| "oauth"` |
| `providerAuthInfoSchema` / `ProviderAuthInfo` | schema + type | One provider's login capability + current state: `id`/`name`/`authTypes`, optional `oauthLoginLabel`/`oauthIsSubscription`, `configured: boolean \| "unknown"` (bounded probe timed out), optional `configuredType`/`configuredSource`, optional `customEndpoint {baseUrl, modelCount}` (a custom OpenAI-compatible provider: editable and removable) |
| `providerAuthListRequestSchema` / `ProviderAuthListRequest`, `providerAuthListResponseSchema` / `ProviderAuthListResponse` | schema + type | `provider_auth_list_request` — list every login-capable provider with current auth state |
| `providerAuthLoginRequestSchema` / `ProviderAuthLoginRequest`, `providerAuthLoginResponseSchema` / `ProviderAuthLoginResponse` | schema + type | `provider_auth_login_request` (`provider`, `authType`) — starts a flow; response `{ ok, flowId?, error? }` returns immediately, before the login itself settles |
| `providerAuthRespondRequestSchema` / `ProviderAuthRespondRequest`, `providerAuthRespondResponseSchema` / `ProviderAuthRespondResponse` | schema + type | `provider_auth_respond_request` (`flowId`, `promptId`, `value`) — answers a pending prompt; `{ ok: false, error: "not_found" }` for an unknown/stale/not-owned flowId or promptId (never leaks which) |
| `providerAuthCancelRequestSchema` / `ProviderAuthCancelRequest`, `providerAuthCancelResponseSchema` / `ProviderAuthCancelResponse` | schema + type | `provider_auth_cancel_request` (`flowId`) — unconditionally idempotent, `{ ok: boolean }` only, **no `error` field on the wire** even for an unknown/not-owned flowId |
| `providerAuthLogoutRequestSchema` / `ProviderAuthLogoutRequest`, `providerAuthLogoutResponseSchema` / `ProviderAuthLogoutResponse` | schema + type | `provider_auth_logout_request` (`provider`) — response `{ ok, stillConfigured?, error? }`; `stillConfigured` flags an ambient credential (e.g. env var) surviving the logout |
| `providerCustomSaveRequestSchema` / `ProviderCustomSaveRequest`, `providerCustomSaveResponseSchema` / `ProviderCustomSaveResponse`, `providerCustomSaveResultSchema` / `ProviderCustomSaveResult` | schema + type | `provider_custom_save_request` (`provider?`, `name`, `baseUrl`, `apiKey?`) — adds or (with `provider`) edits a custom OpenAI-compatible provider; the daemon fetches `<baseUrl>/models`. Payload `{ ok, provider?, models?, error?, message? }` |
| `providerCustomRemoveRequestSchema` / `ProviderCustomRemoveRequest`, `providerCustomRemoveResponseSchema` / `ProviderCustomRemoveResponse`, `providerCustomRemoveResultSchema` / `ProviderCustomRemoveResult` | schema + type | `provider_custom_remove_request` (`provider`) — payload `{ ok, error?, message? }` |
| `viewerSettingsEntrySchema` / `ViewerSettingsEntry`, `viewerSettingsSchema` / `ViewerSettings` | schema + type | One viewer's `{ enabled, config? }` row, and the durable `{ version: 1, viewers: Record<id, entry> }` document; `viewers` is an open record (no id enum, ever) and `config` is an opaque `z.unknown()` blob the protocol never interprets |
| `viewerSettingsGetRequestSchema` / `ViewerSettingsGetRequest`, `viewerSettingsGetResponseSchema` / `ViewerSettingsGetResponse` | schema + type | `viewer_settings_get_request` — fetches the current document; response `{ payload: { settings } }` |
| `viewerSettingsPatchEntrySchema` / `ViewerSettingsPatchEntry`, `viewerSettingsSetRequestSchema` / `ViewerSettingsSetRequest`, `viewerSettingsSetResponseSchema` / `ViewerSettingsSetResponse` | schema + type | `viewer_settings_set_request` (`patch: Record<id, { enabled?, config? }>`) — both patch-entry fields optional (a config-only patch need not restate `enabled`); response `payload.settings` is the EFFECTIVE document after the merge, not an echo of the patch |
| `viewerSettingsUpdateSchema` / `ViewerSettingsUpdate` | schema + type | `viewer_settings_update` — daemon→client broadcast, no `requestId`; a **real `sessionMessageSchema` union member**, not a passthrough push (see note below the table) |
| `contextMethodOrderSchema`, `contextCompactionSettingsSchema` / `ContextCompactionSettings`, `contextCompactionSettingsPatchSchema`, `contextSettingsRequestSchema`, `contextSettingsResponseSchema` / `ContextSettingsResponse`, `contextSettingsSetRequestSchema`, `contextSettingsUpdateSchema` / `ContextSettingsUpdate` | schemas + types | Context settings (sprint-192, `SERVER_FEATURES.contextSettings`): `context_settings_request` / `context_settings_set_request {compaction: partial}` → `context_settings_response.payload.compaction {enabled, methodOrder: "shake_then_summarize" \| "summarize_only", thresholdPercent (-1 or 10–95), thresholdTokens (-1 or 25000–500000)}` (effective values; invalid → `rpc_error invalid`); `context_settings_update {compaction}` broadcast (real union member) |
| `daemonClientInfoSchema` / `DaemonClientInfo`, `daemonStatusSchema` / `DaemonStatus` | schema + type | Daemon status payload (sprint-084): process facts, `agentsByStatus`, connected `clients[]` (`transport: "direct" \| "relay"`, strict enum); both `.passthrough()`, fields only ever added |
| `daemonStatusRequestSchema`, `daemonStatusResponseSchema`, `daemonStatusSubscribeRequestSchema`, `daemonStatusSubscribeResponseSchema` (`{ok:true,intervalMs,status}` \| `{ok:false,error}`), `daemonStatusUnsubscribeRequestSchema`, `daemonStatusUnsubscribeResponseSchema`, `daemonStatusUpdateSchema` (flat push `{payload}`, no `requestId`) / matching `Daemon*` types | schema + type | `daemon_status_*` family, real union members. Gated by `daemonObservability` (shared with the logs family); `daemonStatusRpc` is untouched and handler-less |
| `logLineSchema` / `LogLine` (`{time, level, msg, fields?}`, `level` an open string), `daemonLogsSubscribeRequestSchema` (`minLevel`/`tail` deliberately loose: validated daemon-side as `invalid_level`/`invalid_tail`), `daemonLogsSubscribeResponseSchema` (`{ok:true,minLevel,effectiveLevel,lines,dropped}` \| `{ok:false,error}`), `daemonLogsUnsubscribeRequestSchema`, `daemonLogsUnsubscribeResponseSchema`, `daemonLogLinesSchema` (flat push `{lines,dropped}`, no `requestId`) / matching types | schema + type | `daemon_logs_*` / `daemon_log_lines` family (sprint-085), real union members, all `.passthrough()`. Gated by `daemonObservability` |
| `daemonUpdateInstallKindSchema`, `daemonUpdateStateSchema`, `daemonUpdateStatusSchema` / `DaemonUpdateStatus` | schema + type | Self-update state (`swe/features/self-update.md`): `{currentVersion, installKind, autoCheck, checkedAt?, checkError?, state, lastResult?, skippedVersion?}`. `installKind` is a strict enum (`npm-global`/`docker`/`source`/`unknown`/`binary`); `state` is a **closed** discriminated union on `kind` (`idle`/`checking`/`available`/`installing`/`updating_extensions`/`restarting`/`failed`/`cannot_update`) — an unknown `kind` is rejected and the whole message fails to parse. `code`/`reason` (incl. `unmanaged_binary`)/`checkError`/`outcome` are open strings. `skippedVersion` (milestone 6, D14) is a version that was rolled back. All `.passthrough()` |
| `daemonUpdateStatusRequestSchema`, `daemonUpdateStatusResponseSchema`, `daemonUpdateCheckRequestSchema`, `daemonUpdateCheckResponseSchema`, `daemonUpdateApplyRequestSchema`, `daemonUpdateApplyResponseSchema` (`{ok, error?}`, `error` open string: `not_available`/`cannot_update`/`in_progress`), `daemonUpdateSetAutoCheckRequestSchema` (`{enabled}`), `daemonUpdateSetAutoCheckResponseSchema`, `daemonUpdateStatusPushSchema` (`daemon_update_status` broadcast, no `requestId`) / matching `DaemonUpdate*` types | schema + type | `daemon_update_*` family, real union members, flat (`{requestId, status}` responses). Gated by `daemonUpdate`. **No external-client fixture**: the Rust clients do not consume this family |
| `agentUiPendingRequestSchema` / `AgentUiPendingRequest` | schema + type | One pending extension-UI dialog: `requestId` (daemon-minted), `agentId`, `method`, `expectsResponse`, `payload`, optional `surfaceKey`/`timeoutMs`, `createdAt` |
| `agentUiSurfaceSchema` / `AgentUiSurface` | schema + type | One retained, last-value-wins extension-UI surface (status/widget/title): `agentId`, `method`, `surfaceKey`, `payload`, `updatedAt` |
| `agentUiRequestSchema` / `AgentUiRequest` | schema + type | `agent_ui_request` — daemon→client broadcast, one per provider UI event (dialog or fire-and-forget); `payload` is opaque, never interpreted by the daemon |
| `agentUiResolvedSchema` / `AgentUiResolved` | schema + type | `agent_ui_resolved` — broadcast that a dialog is no longer answerable; `reason: "answered" \| "aborted" \| "timeout"` |
| `agentUiResponseSchema` / `AgentUiResponse` | schema + type | The answer body forwarded to the provider verbatim — every field optional/passthrough, no per-method shape validation (mirrors `respondToPermission`'s `response: unknown`) |
| `agentUiRespondRequestSchema` / `AgentUiRespondRequest`, `agentUiRespondResponseSchema` / `AgentUiRespondResponse` | schema + type | `agent_ui_respond_request` (`uiRequestId`, `response`) — answers a pending dialog; response `{ ok, error? }`, `error: "not_found" \| "unsupported"` (open string, not enumerated) |
| `agentUiListRequestSchema` / `AgentUiListRequest`, `agentUiListResponseSchema` / `AgentUiListResponse` | schema + type | `agent_ui_list_request` (optional `agentId`) — reconnect catch-up: current pending dialogs + retained surfaces, one agent or all |
| `agentTodoSchema` / `AgentTodo`, `agentTodoStatusSchema` / `AgentTodoStatus`, `agentTodosSnapshotSchema` / `AgentTodosSnapshot` | schema + type | One agent's whole todo list (sprint-079/task-002, `swe/features/agent-todos.md`): `{agentId, seq, tasks, truncated?}`, each task `{id, subject, status: "pending" \| "in_progress" \| "completed", activeForm?, description?, owner?, blockedBy?}`. `deleted` is never sent (the enum rejects it). `seq` is per daemon process lifetime and restarts at 1 after a restart |
| `agentTodosListRequestSchema` / `AgentTodosListRequest`, `agentTodosListResponseSchema` / `AgentTodosListResponse` | schema + type | `agent_todos_list_request` (`agentId`) — works for live and process-less agents. Response is flat: success `{requestId, snapshot}` (no `ok`), refusal `{requestId, ok: false, error}` with `error` an open string (`not_found` documented). A session read failure is an empty snapshot, never an error |
| `fileUploadCompleteSchema` / `FileUploadComplete` (`{type, transferId, stream, ok, bytesWritten, error?}`, `.passthrough()`) | schema + type | Real `sessionMessageSchema` member (sprint-096), though the rest of the `file_*` family is schema-less: pushed once to the uploading session when `file_upload_request.ack` was `true`, after the file is renamed into place (`ok`) or the upload failed (`error`, e.g. `rename_failed (EISDIR)`). Gated by `fileTransferAck`. A failed upload leaves the target unchanged and no temporary file |
| `agentTodosUpdateSchema` / `AgentTodosUpdate` | schema + type | `agent_todos_update` `{snapshot}` — broadcast to every active session, no subscribe RPC (like `skills_changed`). Real `sessionMessageSchema` member, not a passthrough push |
| `AGENT_TODOS_MAX_TASKS` (200), `AGENT_TODO_MAX_SUBJECT_CHARS` / `_ACTIVE_FORM_CHARS` (500), `_OWNER_CHARS` (100), `_DESCRIPTION_CHARS` (4000), `_BLOCKED_BY` (50) | consts | Daemon-side limits, applied by truncating with `…`. The schemas deliberately do **not** enforce them (a newer daemon may raise a cap); clients read `AGENT_TODOS_MAX_TASKS` for the "first N" hint |
| `agentSetThinkingRequestSchema` / `AgentSetThinkingRequest`, `agentSetThinkingResponseSchema` / `AgentSetThinkingResponse` | schema + type | `agent_set_thinking_request` (`agentId`, `level`) — sets the agent's thinking level; response resolves to the EFFECTIVE (possibly Pi-clamped) level, never the requested one |
| `agentThinkingLevelsRequestSchema` / `AgentThinkingLevelsRequest`, `agentThinkingLevelsResponseSchema` / `AgentThinkingLevelsResponse` | schema + type | `agent_thinking_levels_request` (`agentId`) — lists thinking levels for the agent's current model; live-sessions-only (drafts answer from the model catalogue client-side), gated by the `thinkingLevels` server feature flag |
| `skillInfoSchema` / `SkillInfo` | schema + type | One resolved Agent Skill from Pi's `DefaultPackageManager.resolve()`: `name`, `path`, `enabled`, `origin` (open string — `"agent_dir" \| "agents_dir" \| "package" \| "settings_path"` today), `originLabel`, `removable`, optional `description`/`packageSource`/`shadowedBy`/`symlinkTarget`/`provenance: {source, sourceUrl?, installedAt?}`/`disableModelInvocation`/`warnings` |
| `piPackageInfoSchema` / `PiPackageInfo`, `piPackageResourcesSchema` / `PiPackageResources` | schema + type | One `settings.json` `packages[]` entry resolved against disk: `source`, `kind: "npm" \| "git" \| "local"`, `identity`, `pinned`, `curated`, `filtered`, `skillCount`, `enabled` (false when every resource filter is `[]`), `resources: {extensions, skills, prompts, themes}` (what Pi loads from it now) |
| `skillsListRequestSchema` / `SkillsListRequest`, `skillsListResponseSchema` / `SkillsListResponse` | schema + type | `skills_list_request` (sprint-075/task-001, `swe/architecture/pi-resource-management.md` § Wire family `skills_*`) — `{}`; response `{ok, error?, message?, skills: SkillInfo[], packages: PiPackageInfo[]}` — `ok`/`error` are domain fields (same idiom as `extension_packs_set_response`), never `rpc_error` |
| `skillsSetEnabledRequestSchema` / `SkillsSetEnabledRequest`, `skillsSetEnabledResponseSchema` / `SkillsSetEnabledResponse` | schema + type | `skills_set_enabled_request` (`path`, `enabled` — both required) — response same shape as `skills_list_response` |
| `skillCategoryInfoSchema` / `SkillCategoryInfo` | schema + type | One category of a package's skill catalog: `id`, `label`, `always`, `default`, `enabled`, `skillCount`. Carried in `PiPackageInfo.skillCategories: {setup?, categories[]}` (optional); `SkillInfo.category?` names a skill's category. Feature `skillCategories` |
| `skillsSetCategoriesRequestSchema` / `SkillsSetCategoriesRequest`, `skillsSetCategoriesResponseSchema` / `SkillsSetCategoriesResponse` | schema + type | `skills_set_categories_request` (`source`, `enabled: Record<categoryId, boolean>`) — response same shape as `skills_list_response`; domain errors `not_found`, `no_categories`, `invalid_category`, `package_off`, `settings_unreadable` |
| `skillsChangedSchema` / `SkillsChanged` | schema + type | `skills_changed` — daemon→client broadcast, no `requestId`; every connected client re-lists. `reason` is a plain string (`"mutation" \| "external"` documented, not an enum) so a future reason stays append-only, same idiom as `agent_timeline_reset`'s `reason` |
| `extensionPacksChangedSchema` / `ExtensionPacksChanged` | schema + type | `extension_packs_changed` — daemon→client broadcast, no `requestId`; clients re-list. `reason` is a plain string (`prerequisite` = a prerequisite state changed). Extension-pack list/set responses also carry optional `syncInProgress`; the sync report carries optional `removed`/`kept` and failures an optional `action` (`"install" \| "remove"`) |
| `skillsRemoveRequestSchema` / `SkillsRemoveRequest`, `skillsRemoveResponseSchema` / `SkillsRemoveResponse` | schema + type | `skills_remove_request` (sprint-076/task-001) — `path` (one top-level skill; packages are `pi_packages_remove_request`); response `{ok, error?, message?, stderr?, skills, packages}` — `stderr` is the spawned `skills remove` tail on a failed mutation |
| `itemResultSchema` / `ItemResult` | schema + type | One engine's outcome (`{target, ok, error?, stderr?}`) inside a `results[]` array — used by `skills_update_all_response` and `skills_install_response` |
| `skillsUpdateAllRequestSchema` / `SkillsUpdateAllRequest`, `skillsUpdateAllResponseSchema` / `SkillsUpdateAllResponse` | schema + type | `skills_update_all_request` (sprint-076/task-001) — `{}`; response `{ok, error?, message?, results: ItemResult[], skills, packages}`, one `ItemResult` per engine; today only `agent-skills` (`skills update -g -y`; Pi packages are updated by `extensions_update_request`) |
| `previewSkillSchema` / `PreviewSkill` | schema + type | One installable skill inside a `skills_repo`/`local_path` preview: `name`, `relPath`, `valid`, `exists`, optional `description`/`warnings` — `valid` means frontmatter had a name+description, `exists` means `~/.agents/skills/<sanitized-name>` is already present |
| `skillsPreviewRequestSchema` / `SkillsPreviewRequest`, `skillsPreviewResponseSchema` / `SkillsPreviewResponse` | schema + type | `skills_preview_request` (sprint-077/task-002, `source` only) — response `{ok, error?, message?, kind, source, skills: PreviewSkill[]}`; `kind`/`source` are the daemon's own `detect(source)` result and the echoed request `source`, present even on a domain failure; `pi_npm`/`pi_git` answer `{ok:false, error:"pi_package_source"}` (Settings → Extensions installs Pi packages) |
| `skillsInstallRequestSchema` / `SkillsInstallRequest`, `skillsInstallResponseSchema` / `SkillsInstallResponse` | schema + type | `skills_install_request` (sprint-077/task-002) — `source`, optional `skills: string[]` (picked names, `skills_repo` only), optional `replace`; response `{ok, error?, message?, results: ItemResult[], skills, packages}`; a `pi_npm`/`pi_git` source is refused as `pi_package_source` |
| `piPackagesListRequestSchema`, `piPackagesListResponseSchema`, `piPackagesInstallRequestSchema` (`{source}`: the install field's text), `piPackagesInstallResponseSchema`, `piPackagesRemoveRequestSchema` (`{source}` as listed), `piPackagesRemoveResponseSchema`, `piPackagesSetEnabledRequestSchema` (`{source, enabled}`), `piPackagesSetEnabledResponseSchema` / matching `PiPackages*` types | schema + type | `pi_packages_*` (Settings → Extensions → Your packages), real union members. Every answer is `{ok, error?, message?, packages}` (install and remove add `stderr?`); `ok`/`error` are domain fields, never `rpc_error`. No feature flag |
| `secretViewSchema` / `SecretView`, `MCP_SERVERS_ERROR_CODES` / `McpServersErrorCode`, `mcpServerViewSchema` / `McpServerView`, `mcpStatusToolSchema` / `McpStatusTool`, `mcpStatusServerSchema` / `McpStatusServer`, `mcpStatusSnapshotSchema` / `McpStatusSnapshot` | schema + types | MCP data shapes (sprint-201, `mcp-*.ts` below): `SecretView` is `{kind:"reference", value}` or `{kind:"set"}` (literal secrets never cross the wire); `MCP_SERVERS_ERROR_CODES` are the known `error` strings (`config_unreadable`, `invalid`, `exists`, `not_found`, `stale`, `too_large`, `write_failed`, `sign_out_failed`, `spawn_failed`, `not_oauth`) of these open-string answers. `McpStatusSnapshot.state` is `none \| running \| ready \| unavailable`, `reason` is `timeout \| spawn_failed \| unparsable`; a server row's `state` is Pi's open string and `tools[].exposure` is an entry exposure (alias included); all `.passthrough()` |
| `mcpServersListRequestSchema` / `mcpServersListResponseSchema` (+ `McpServersList*` types), `mcpServersSaveRequestSchema` / `ResponseSchema`, `mcpServersPatchRequestSchema` / `ResponseSchema`, `mcpServersRemoveRequestSchema` / `ResponseSchema`, `mcpServersImportRequestSchema` / `ResponseSchema`, `mcpServersSetOptionsRequestSchema` / `ResponseSchema`, `mcpServersSignOutRequestSchema` / `ResponseSchema`, `mcpServersStatusRequestSchema` / `ResponseSchema`, `mcpServersChangedSchema` / `McpServersChanged`, `mcpServersStatusUpdateSchema` / `McpServersStatusUpdate` | schemas + types | The `mcp_servers_*` family and its two broadcasts, real union members (sprint-201). Requests/responses: list (also carries `configPath`, `logPath`, optional `autoEnableCodemode`, `builtinDisabled`; `config_unreadable` keeps paths and `message`), save (`name`, `mode: add\|replace`, `entry`, `expectedHash?`, `keepSecrets?`), patch (`name`, `expectedHash`, `enabled?`, `exposure?: canonical \| null`), remove (`signOut`), import (`servers`, `replace: name→expectedHash`), set options (`autoEnableCodemode: boolean \| null`), sign-out (`name`), status (`refresh?` → optional `status`). Every answer is a domain answer `{ok, error?, message?, …}`, never `rpc_error`. `mcp_servers_changed` (`reason`: open string, `reason:"mutation"` today) and `mcp_servers_status_update` (`status`) are broadcast to every session with no subscribe RPC and no `requestId`. Feature flag `mcpServers` (added 0.3.36) |
| `tool_call.parentCallId` (optional `string`) | field on `agent_stream` `tool_call` | The `callId` of the calling tool call for a nested call (e.g. a `codemode` script's `ctx.executeTool` call); absent for model-issued calls. No feature flag: an old client renders it flat (swe/features/mcp-servers.md § Timeline) |
| `rpcErrorSchema` / `RpcError` | schema + type | Correlated RPC error response |
| `sessionMessageSchema` / `SessionMessage`, `sessionMessageUnionSchema` | union / discriminated union | All currently-defined session message types: the discriminated union plus the `agent_stream_subscribe_response` answers |
| `sessionMessageBaseSchema` / `SessionMessageBase` | schema + type | Structural fallback (`{ type: string }.passthrough()`) for any session message not yet in the union |
| `sessionEnvelopeSchema` / `SessionEnvelope` | schema + type | `{ type: "session", message }` top-level envelope |
| `topLevelEnvelopeSchema` / `TopLevelEnvelope` | discriminated union | hello \| status \| ping \| pong \| session |
| `rpcName(domain, sub, op, dir)` | function | Build a canonical dotted RPC name |
| `agentStatusEnum` / `AgentStatus` | enum | `initializing \| idle \| running \| error \| closed` |
| `wireTimestampSchema` / `WireTimestamp` | schema | `number \| ISO-8601 string` (never narrowed) |

**`assistant_message.final` / `reasoning.final` — block-close markers.** `assistant_message` and
`reasoning` are *deltas*: the daemon emits one per Pi `text_delta`/`thinking_delta` and the client
concatenates them into one row. `final: true` marks the event that closes the block (mapped from
Pi's `text_end`/`thinking_end` in `packages/server/src/agent/providers/pi/event-mapper.ts`), which
is the only in-band signal that the text will not grow. Live markers carry no `text` of their own;
restored history (`session-hydration.ts`) sets `final` alongside the block's full text, since a
persisted block is complete by definition. Renderers use it to leave their cheap streaming tier
(the workbench swaps plain text for markdown here) instead of waiting for `turn_completed`, which
is one `agent_end` — an entire tool loop — away. Append-only-safe: a client that ignores `final`
sees a textless `assistant_message` and no-ops on it.

**`provider_auth_flow_event` — passthrough push, deliberately no union entry.** The per-flow
progress push for the `provider_auth_*` RPC family (`kind: "info" | "auth_url" | "device_code" |
"progress" | "prompt" | "prompt_cancelled" | "done"`, `flowId`, an event-shaped payload) rides
`sessionMessageBaseSchema`'s structural `{ type: string }.passthrough()` fallback, exactly like
`checkout_status_update` and `file_changed`. Do not "fix" this by adding a dedicated schema entry —
it is the established pattern for a per-session progress push that is not itself a durable,
multi-client RPC response.

**`viewer_settings_update` — real union member, deliberately NOT a passthrough push
(sprint-073/task-001).** Unlike `provider_auth_flow_event`/`checkout_status_update`/
`file_changed` above, this push is a member of `sessionMessageSchema`
itself. Those three are per-session progress notices about state that lives elsewhere (a flow,
a git status poll, a filesystem watch); `viewer_settings_update` instead carries
the same durable multi-client document `viewer_settings_get_response`/`viewer_settings_set_response`
do, and every client parses it on a hot path (the tab-layout replay gate,
`swe/architecture/viewer-plugin-system.md` § Prerequisite). That combination — durable document,
hot parse path — is the same posture that earned `provider_auth_*`'s five RPC pairs real schema
entries; it extends to this push too, where `provider_auth_flow_event` (ephemeral, UI-progress-only)
did not need one.

**`agent_ui_*` — real union members, not a passthrough push.** Unlike every family above,
`agentUiRequestSchema`/`agentUiResolvedSchema`/`agentUiRespondRequestSchema`/`-ResponseSchema`/
`agentUiListRequestSchema`/`-ResponseSchema` are all registered directly in `sessionMessageSchema`'s
discriminated union (root `AGENTS.md`'s § Protocol overview). `payload` on `agentUiRequestSchema`/
`agentUiPendingRequestSchema` is intentionally `z.unknown()` (well, an untyped passthrough object) —
the daemon forwards whatever the provider adapter produced without validating per-method shape; only
the envelope fields (`requestId`, `agentId`, `method`, `expectsResponse`, optional `surfaceKey`/
`removed`/`timeoutMs`) are real schema.

### `client-capabilities.ts`

| Export | Description |
|--------|-------------|
| `CLIENT_CAPS` | `custom_mode_icons`, `reasoning_merge_enum`, `terminal_reflowable_snapshot`, `inline_image_markdown`, `file_link_markdown`, `mermaid_diagram_markdown`, `svg_diagram_markdown` — flags the client advertises in `hello.capabilities` |
| `SERVER_FEATURES` | `providersSnapshot`, `checkoutGithubSetAutoMerge`, `daemonStatusRpc`, `terminal-restore-modes`, `checkoutRefresh`, `extensionPacks`, `providerAuth`, `extensionUi`, `thinkingLevels`, `viewerSettings`, `forkNewSession`, `compactionEvents`, `skills`, `agentTodos`, `daemonObservability`, `fileTransferAck`, `fileCopy`, `contextShake`, `contextSettings`, `skillCategories`, `mcpServers` — features the daemon advertises in `server_info.features` (`contextShake` (sprint-191, added 0.3.32): `agent_shake_request` is answered and a shake is shown as a `compaction` stream event with `method: "shake"`; `fileCopy` (sprint-189, added 0.3.28): `file_copy_request {path, destinationDir}` is answered with `file_copy_response` and `file_move_request` honours the optional `overwrite` flag; the file RPCs are untyped records handled in `packages/server/src/files/file-explorer.ts`, so the flag is the only protocol-side artefact; `fileTransferAck` (sprint-096): `file_upload_request.ack: true` is honoured and answered with a `file_upload_complete` push; `compactionEvents`: the daemon emits `compaction` stream events for manual and automatic compactions and rejects `agent_compact_request` with `busy` while the agent is running or already compacting; `daemonObservability` (sprint-085): gates the read-only `daemon_status_*` and `daemon_logs_*` / `daemon_log_lines` families (`daemonStatusRpc` stays advertised with no handler); `agentTodos` (sprint-079): gates the `agent_todos_*` family; `skills` (sprint-075/task-001): gates the `skills_*` RPC family — list + toggle Agent Skills, see `swe/architecture/pi-resource-management.md`; `skillCategories`: `skills_set_categories_request` is answered and packages/skills carry category data; `mcpServers` (sprint-201/task-004, added 0.3.36): gates the `mcp_servers_*` request/response family and both `mcp_servers_*` broadcasts; `tool_call.parentCallId` has no flag) |
| `SERVER_FEATURES.daemonUpdate` | feature key | Added 0.0.130: the `daemon_update_*` family and `daemon_update_status` broadcast are spoken. Says nothing about whether the install can update; `DaemonUpdateStatus.state` does |
| `supports(caps, flag)` | Returns `true` iff `flag` is in `caps` (handles Set, array, object, undefined) |

### `binary-frames/terminal-stream-protocol.ts`

Binary frame layout: `[1-byte opcode][1-byte slot][payload]`.

| Export | Description |
|--------|-------------|
| `TerminalOpcode` | `Output=0x01, Input=0x02, Resize=0x03, Snapshot=0x04, Restore=0x05` |
| `TerminalFrame` | Discriminated union of decoded frames |
| `encodeTerminalFrame(frame)` | Encode a `TerminalFrame` → `Uint8Array` |
| `decodeTerminalFrame(bytes)` | Decode `Uint8Array` → `TerminalFrame` (throws `TerminalFrameError` on bad input) |

- `slot` (0–255) demuxes multiple terminals on one WebSocket.
- `Resize` payload is UTF-8 JSON `{ rows, cols }`.
- All other payloads are raw bytes (pass-through) — **except** `Restore`, whose payload is a
  `ScreenBuffer.serialize()` result (a redraw of the daemon's screen model), not a byte-ring replay
  (sprint-053/task-004). `Restore` is live and emitted, not reserved: a subscription negotiates it by
  requesting `restoreMode: "reflowable"` on `subscribe_terminal_request` while both
  `CLIENT_CAPS.terminal_reflowable_snapshot` (sent) and `SERVER_FEATURES["terminal-restore-modes"]`
  (advertised) hold; any other combination — including a request the daemon doesn't support — is
  served the basic `Snapshot` tier instead, and `SubscribeTerminalResponse.restoreMode` echoes
  whichever tier was actually served (`packages/server/AGENTS.md`'s Terminal subsystem section).
- Uses `Uint8Array` (not `Buffer`) — runs in browser/RN.

### `binary-frames/file-transfer-protocol.ts`

Binary framing for file download/upload operations. Frame layout `[1-byte opcode][1-byte stream][payload]`;
`stream` (0–255) multiplexes concurrent transfers on one socket.

### `binary-frames/slots.ts`

| Export | Description |
|--------|-------------|
| `SLOT_SPACE` | `256` — the one-byte slot/stream id space both binary codecs share |
| `nextFreeSlot(inUse, cursor?)` | Lowest free id at or after `cursor` (wrapping), or `null` when all 256 are live. `inUse` is any `Map`/`Set` of live ids |

Slot/stream ids are a **pool, not a counter**: every allocator must recycle the ids of finished
terminals/transfers. A bare `next++` emits `256` on the 256th hand-out and every `encode*Frame`
call throws from then on. Allocation walks forward from a caller-held cursor rather than always
returning the lowest free id, so a just-released id is the last one reused — a stale peer-side
subscription is not immediately re-pointed at a new transfer.

### `endpoint.ts`

Parses a daemon target string into an `EndpointDescriptor`:
- `host:port`, `host`, `tcp://…`, `ws://…`, `wss://…` → `{ host, port, ssl, password?, raw }`
- Default port: `6767` (`DEFAULT_DAEMON_PORT`)

### `mcp-servers.ts`

Zod mirror of Pi's `mcp.json` entry shape (Pi 1.11.0; Pi exports neither its config loader nor its
JSON schema). `packages/server/src/mcp/` validates writes and views with it and the workbench form /
Paste JSON validates before sending; everything is `.passthrough()` so unknown keys survive.

| Export | Description |
|--------|-------------|
| `mcpServerNameSchema` | `/^[A-Za-z0-9_-]+$/` (Pi's server-name rule; no length cap) |
| `mcpCollisionKey(name)` | `name.replaceAll("-", "_")` — names differing only in `-`/`_` collide (Pi's `mcp__<server>` namespace) |
| `MCP_EXPOSURES` / `McpExposure`, `MCP_EXPOSURE_ALIASES`, `mcpExposureSchema`, `mcpEntryExposureSchema` / `McpEntryExposure` | `codemode \| deferred \| direct \| hidden`; the alias `codemode-deferred` → `codemode` is accepted by `mcpEntryExposureSchema` (used by `mcp.json` entries, the read views `mcpServerViewSchema` and `mcpStatusToolSchema`, and the workbench form's `MCP_EXPOSURE_OPTIONS`). Only the patch request's `exposure` (`mcpServersPatchRequestSchema`) uses the canonical `mcpExposureSchema` (no alias) |
| `mcpServerEntrySchema` / `McpServerEntry` | One entry: stdio (`command`) xor HTTP (`url`); both/neither invalid; `type` (`stdio \| http \| streamable-http`; `sse` rejected with its own message) must match the transport; `url` must be `http(s)`; `auth` is HTTP-only and needs `https` or a loopback host; `headers` values reject CR/LF/NUL; `timeout` > 0; `protocol` `auto \| 2026-07-28`; optional `enabled`, `description`, `exposure`, `toolExposure`; `oauth` mirrors Pi's `validateOAuth` + `clientRegistration:"cimd"` rules (8 fields, loopback `callbackUrl` without query/fragment, port match, CIMD restrictions, `authServerMetadataUrl`) |
| `mcpConfigFileSchema` / `McpConfigFile` | `{ $schema?, autoEnableCodemode?, mcpServers? }`, unknown keys kept; entries stay `unknown` (callers validate one by one so one bad entry never hides the others) |
| `mcpIssueReason(error)`, `mcpImportIssuesReason(error, rawServers?)`, `mcpServerEntryIssue(entry)`, `mcpServerNameIssue(name)` | Readable first-issue reasons; `mcpImportIssuesReason` names every bad imported server and reports `-`/`_` collisions even when other entries failed validation |

### `provider-manifest.ts`

UI-only scaffolding types:
- `ProviderDefinition`, `AgentCapabilityFlags` — includes `supportsTodos?: boolean` (sprint-079: the provider implements `onTodos`/`readTodos`; the daemon uses it to skip providers without the members) and `supportsExtensionUi?:
  boolean` (sprint-066): UI-presentation metadata only, like every other flag in this file (see its
  own header comment) — it does **not** gate whether the daemon forwards extension UI traffic (the
  Pi adapter and the mock provider both do so unconditionally); both `pi` and `mock`
  (`PI_CAPABILITIES`/`MOCK_CAPABILITIES`, `packages/server/AGENTS.md`) set it `true`
- `providerIdSchema` — must match `/^[a-z][a-z0-9-]*$/`

### `source-detect.ts`

Pure, zero-dependency classifier for a skill install source string
(`swe/architecture/pi-resource-management.md` § Source kinds), shared verbatim by the workbench
(live label while the user types a source in `InstallSkillDialog`) and the daemon's own
`resources/source-detect.ts` wrapper — the **daemon's** classification is always authoritative;
`skills_preview_request`/`skills_install_request` carry only `source` on the wire, never a
client-sent `kind`.

| Export | Description |
|--------|-------------|
| `SkillSourceKind` | `"pi_npm" \| "pi_git" \| "skills_repo" \| "local_path"` |
| `DetectedSkillSource` | `{ kind, normalized }` |
| `detectSkillSource(input)` | Returns `DetectedSkillSource \| null`; `null` covers relative paths, bare words, non-git `http(s)` file URLs, and empty input — rendered as "Unrecognized" client-side, `invalid_source` daemon-side |

No filesystem access: `local_path` is recognized purely syntactically (absolute or
`~`-prefixed); `normalized` is the whitespace-trimmed input, nothing more — splitting a
`skills_repo` URL's `/tree/<ref>/<path>` subpath or expanding a `local_path`'s `~` is each
consumer's own job, not this classifier's.

### `pi-package-source.ts`

Pure, zero-dependency parser for the Settings → Extensions install field, shared by the workbench
(live hint while the user types) and the daemon (`pi_packages_install_request` parses the text
again and never trusts the client's reading).

| Export | Description |
|--------|-------------|
| `parsePiPackageSource(input)` | `{ok: true, kind: "npm" \| "git" \| "local", source, pinned}` or `{ok: false, problem, detail?, suggestion?}`. Accepts `npm:…`, `git:…`, an `http(s)://`/`ssh://`/`git://` URL (Pi treats it as git) or an absolute/`~/` path, alone or after `pi install` and a leading `$`. Refuses `-l`/`--local` (`local_scope`), other options, more than one source, relative paths, and a bare name or `git@host:repo` (`missing_prefix`, with the `npm:`/`git:` form as `suggestion`). `pinned`: an `@version`/`@ref` in the last path segment |
| `describePiPackageSourceProblem(parsed)` | The sentence a refusal shows ("Did you mean npm:pi-deltabox?") |
| `PiPackageSourceKind`, `PiPackageSourceProblem`, `ParsedPiPackageSource` | Types of the above |

---

## Invariants

- **Zero workspace imports.** `protocol` must compile and run without any other `@av-pi-studio/*`
  package. Check `package.json` — the only dependency is `zod`.
- **Append-only.** Never remove a field from a schema, never narrow a type, never change a
  discriminant value. All new fields must be optional with a default or `optional()`.
- **Cross-platform binary codecs.** Use `Uint8Array`, not `Buffer`. No Node-only APIs.
- **Schema passthrough.** Most schemas use `.passthrough()` so unknown future fields survive
  decode without errors on older clients.
- **`rpcName()` for new RPCs.** New handlers must use the dotted `domain.provider.operation.direction`
  convention. Legacy flat names are accepted via aliases but never generated.
- **`agent_fork_request` creates a new session (sprint 188).** `agentForkResponseSchema.payload` is
  `{text, agent, images?}`: `agent` is required and parsed by `agentListEntrySchema` (the
  `list_agents_response.agents[]` entry, keyed by `agentId`, passthrough), `text` is the selected
  message's text, `images` its `{mimeType, data}[]`. The old `cancelled` field and the
  `agent_timeline_reset` push are gone; `SERVER_FEATURES.forkNewSession` replaced `forkTimelineSync`
  and gates the fork UI. Failures are `rpc_error` with code `not_found`, `busy`, `not_forkable` or
  `invalid_entry`. External fixtures are at `formatVersion` 6.
- **MCP servers added no external-client fixture (sprint 201).** The `mcp_servers_*` family and the
  two `mcp_servers_*` broadcasts are additive and not consumed by external clients; `tool_call.parentCallId`
  is optional on an existing schema.
- **Not every RPC has a schema here.** `list_agents_request`/`list_agents_response` is a real,
  actively-used daemon RPC (`agentId`/`status`/`title`/`cwd`/`labels`/`lastActivity`/`hasHistory`/
  `provider`/`model`; `hasHistory` — a prompt was accepted or the record has a persistence handle —
  was added without a schema change, in the fixture `list_agents_response.json`, sprint 167) that
  has never been given a Zod schema — both server (`daemon/bootstrap.ts`,
  `dev-bootstrap.ts`) and client (`use-session-restore.ts`) handle it as an untyped
  `Record<string, unknown>` with a local TS interface cast. Don't assume every wire message is
  covered by this package; grep the actual handler registration before assuming a schema exists.

---

## External-client fixtures (`fixtures/external-clients/`) — a published contract

One canonical JSON frame per wire message an external client (first the Rust dashboard) consumes
or sends, listed in `manifest.json` (`formatVersion`, per-file `type`/`direction`, `response` for
requests, `exception` for schema-only fixtures no daemon path emits). The directory path is part of
the contract. **A fixture's shape is the contract for clients outside this repo**:

- Additive change (new optional field / variant / message): edit or add the fixture, nothing else.
- Breaking change (field removed/renamed/retyped, variant removed, `requiresFeature` changed): edit
  the fixture in the same commit, bump `formatVersion`, add a dated `CHANGELOG.md` entry naming the
  file, and add a `COMPAT(...)` note if an old daemon still emits the old shape. The signature guard
  in `external-fixtures.test.ts` fails otherwise; `npm run fixtures:update -w @av-pi-studio/protocol`
  regenerates `.signatures.json` and itself refuses an unacknowledged breaking change.
- Layer A (`src/external-fixtures.test.ts`, no daemon): manifest ↔ directory equality, fixture
  format, Zod validation where a schema exists, secret scan, signature guard. Layer B is
  `packages/server/src/daemon/external-fixtures-e2e.test.ts`. `README.md` in the directory has the
  full format and the how-to-add steps. The tool-permission family is retired and has no fixtures.
- File-transfer and terminal families (sprint-096, `since` 0.0.118): `file_download_*` (reshaped at
  `formatVersion` 2, `since` 0.0.119, `requiresFeature: "fileDownloadRanges"`: by `path`, answered
  before the stream, with `totalBytes`/`mtimeMs`/`offset`/`length`; the token fixtures are gone;
  sprint-097 added, additively, `file_download_request.range`, `file_download_response.rejected` and
  the `file_download_cancel_*` pair, whose response fixtures the deterministic `not_found` outcome),
  `file_upload_*`, `file_upload_complete` (`requiresFeature: "fileTransferAck"`,
  as is the `ack` upload request), `{create,subscribe,list,rename,capture,kill}_terminal_*` and the
  `terminals_update` broadcast. Most have no Zod schema (Layer B is their only guard);
  `file_upload_complete` is validated by `fileUploadCompleteSchema`.
- Create and send (`since` 0.0.134, additive, `formatVersion` stays 2): `create_agent_request` /
  `create_agent_response` and `send_agent_prompt` / `agent_prompt_response` (`payload.agentId`, no
  `status`; validated by their Zod schemas). Both answers mean *accepted*, not "the turn finished";
  Layer B also proves the answer precedes the turn's first `agent_stream` frame and the turn ends in
  one `agent_update`. The `CHANGELOG.md` entry records the behaviour change that is breaking for a
  client that waited on the answer. `rpc_error`'s `code` is an open string (`unknown_message_type`,
  `handler_error`, `shutting_down`, `too_many_requests` today).
- Agent stream subscriptions (`since` 0.0.141, **`formatVersion` 3**, no feature flag):
  `agent_stream_subscribe_request` → `agent_stream_subscribe_response` (page), `.unchanged` and
  `.refused` (flat messages; all three share one `type`, so the page fixture is the pair's
  `response`), `agent_stream_unsubscribe_request` → `agent_stream_unsubscribe_response`;
  `fetch_agent_timeline_response` gained `timelineId` and `hasOlder`. `hello.agentStreams.json` was
  removed with the hello member (an `agent_stream` frame now reaches only subscribers). The
  `CHANGELOG.md` entry also records the behaviour changes: batched text frames and a `final` frame
  that may carry text. Layer B's scenario subscribes before it expects `agent_stream`; its capture
  skips an empty subscribe page so the page fixture shows an item.
- Binary frames (sprint-096, `since` 0.0.118): ten fixtures (`file_transfer.{begin,begin.download,chunk,end,error}`,
  `terminal.{output,input,resize,snapshot,restore}`; `begin.download` is the 0.0.119 `Begin` with
  `totalBytes`/`mtimeMs`/`offset`/`length`, a second fixture for the `Begin` opcode) in the **`binary/` subdirectory** with their own
  `binary/manifest.json` and `formatVersion`. A subdirectory, not top-level files, because the Rust
  dashboard's vendored-fixture test fails on any top-level `*.json` that `manifest.json` does not
  list. Each holds a complete frame as `hex` plus its `decoded` form; `src/external-binary-fixtures.test.ts`
  decodes/encodes every one with the real codec and fails on an unlisted or missing file. No live layer,
  no signature guard: changing a frame's `hex` or `decoded` shape is breaking (bump the binary
  `formatVersion` + dated `CHANGELOG.md` entry).

---

## How to add a new wire message type

1. Define the Zod schema + TypeScript type in `messages.ts` (or a new sub-file).
2. Add it to `sessionMessageUnionSchema`'s discriminated union (a message whose answers share one `type` is added to `sessionMessageSchema` itself, as `agent_stream_subscribe_response` is).
3. Export from `index.ts`.
4. Write a round-trip test in `messages.envelopes.test.ts` or a new `*.test.ts`.
5. Update `server`'s `HandlerRegistry` to register the handler.

---

## Testing

```bash
npx vitest run packages/protocol   # run only protocol tests
# or from root:
npm test
```

Tests are Vitest and live alongside source files as `*.test.ts`.
