# `@av-pi-studio/client` — AGENTS.md

Low-level WebSocket driver (`DaemonClient`) and high-level SDK facade (`PiStudioClient`), plus
relay E2EE transport, pairing, and binary-frame demux (terminal + file-transfer). This package is
consumed by `cli` and the `workbench` (rendered by `web-client`).

---

## Purpose

Provides:

1. **`DaemonClient`** — low-level: WebSocket (or relay) transport, `hello` handshake, JSON+binary
   framing, RPC correlation (request → response by `requestId`), ping/pong liveness, session-message
   and binary-frame fan-out, and a pluggable `Transport` abstraction.
2. **`PiStudioClient`** — high-level facade: typed handles for agents, workspaces, and providers
   that wrap `DaemonClient.request()` calls with named methods matching the server RPC types.
3. **`ReconnectionManager`** — exponential backoff reconnector that re-issues the `hello`
   handshake after a socket drop and rehydrates `serverId`/`features`.
4. **`TerminalStreamRouter`** — demuxes incoming binary terminal frames by slot to per-slot
   subscribers, and encodes outbound input/resize frames.
5. **`FileTransferClient`** — downloads a file (or a byte range of it) by path, handing the
   `Begin → Chunk* → End` frames to a sink or collecting them into one buffer, with progress and
   abort, and drives chunked uploads the other way
   (request an upload stream, then push `Begin → Chunk* → End` frames the server writes to disk).
6. **`createRelayTransport`** + **`parsePairingUrl`** — the client side of the E2EE relay: connects
   through a relay server instead of directly to the daemon, using the same `Transport` interface
   as a direct WebSocket, so `DaemonClient` doesn't need to know which one it's using.
7. **Extension UI SDK** (`agent-ui-state.ts` + `agent-ui-controller.ts`, sprint-067) — the client
   consumer of the daemon's `agent_ui_*` wire family (sprint-066): a pure reducer/selectors module
   (including resolved-dialog retention and in-flight submission tracking, sprint-067/task-005)
   plus a controller wiring layer over `PiStudioClient`. **Nothing in this repo renders it yet** —
   see § Extension UI below.
8. **Agent Todos SDK** (`agent-todos-state.ts`, sprint-079/task-008) — the client consumer of the
   daemon's `agent_todos_*` wire family (sprint-079): `PiStudioClient.listAgentTodos`/
   `onAgentTodosUpdate`/`hasAgentTodosCapability`, plus a pure per-agent last-value-wins reducer
   with reconnect-safe `seq` reset. No controller layer here — the consumer (sprint-080's
   workbench store) wires it.

---

## Source layout

```
src/
  index.ts                    Public barrel (re-exports everything below).
  transport.ts                Transport interface + AnyWebSocket/WsFactory + createWebSocketTransport().
  relay-transport.ts          createRelayTransport() + relayDialUrl() + RelayConnectError — protocol-2 E2EE relay Transport (same interface as direct WS).
  relay-transport.test.ts
  pairing.ts                  parsePairingUrl() — parse the pairing-URL fragment (offer + host or offer + relay/relayTls). `pairing-link.vectors.json` (next to it) is the shared test file: `pairing.test.ts` and the desktop's Rust parser (`desktop/crates/model/src/pairing.rs`) both read it.
  daemon-client.ts            DaemonClient — WS/relay driver, handshake, RPC, liveness.
  daemon-client.test.ts
  pistudio-client.ts          PiStudioClient — high-level SDK facade + agent/workspace/provider handles + Extension UI + Agent Todos SDK surface.
  pistudio-client.test.ts
  agent-ui-state.ts           Pure Extension UI reducer/selectors + resolved-dialog retention (sprint-067) — no DOM, no I/O, no timers.
  agent-ui-state.test.ts
  agent-ui-controller.ts      AgentUiController — subscribe-then-list rehydration, reconnect resync, agent-lifecycle pruning.
  agent-ui-controller.test.ts
  agent-todos-state.ts        Pure Agent Todos reducer/selectors (sprint-079) — no DOM, no I/O, no timers.
  agent-todos-state.test.ts
  agent-stream.ts             AgentStreamHub — the one daemon subscription per agent behind `timeline.subscribe` (shared by local subscribers, `known`/`onSnapshot`, resubscribes on reconnect, drops frames at or below the held `seq`); AgentStreamError, AgentStreamSnapshot, AgentStreamSubscription types.
  agent-wait.ts               Pure settle decisions (settledStatusOf/settledByMessage/settledByListing) + waitForAgentIdle() — what `agent(id).waitForIdle()` runs; WaitForIdleTimeoutError, WaitForIdleConnectionClosedError.
  agent-wait.test.ts
  test-support/
    scripted-daemon.ts        makeScriptedDaemon()/makeFacade() — shared fake-transport harness for pistudio-client.test.ts, agent-wait.test.ts and agent-ui-controller.test.ts. Answers `create_agent_request`/`send_agent_prompt` at acceptance (answer, then `agent_update running`, rows, a settle; `busy` refusal while the agent runs), tracks each agent's status and `hasHistory` (a prompt was accepted) for `list_agents_request`; `holdTurns` leaves turns running until `fake.settle(agentId, "idle" | "error")`. Keeps a timeline per agent (id + seq-numbered rows) and, like the daemon, sends `agent_stream` only for agents the connection subscribed to (`agent_stream_subscribe_request` answers page / `unchanged` / `not_found`, `agent_stream_unsubscribe_request`; a `hello` or `drop()` clears subscriptions): `fake.emit(agentId, event)` records a row and sends the frame, `fake.subscribed()`. A snapshot's `items` are projected `other` items (one per row), the shape the workbench replays.
  reconnect.ts                ReconnectionManager — backoff reconnect + capability rehydrate.
  terminal-stream-router.ts   TerminalStreamRouter — binary terminal frame demux/encode by slot.
  terminal-router.test.ts
  file-transfer-client.ts     FileTransferClient — ranged download (downloadTo/download, abort, progress) + upload, binary frame demux.
  file-transfer-client.test.ts
  file-transfer-upload.test.ts  Paced/acknowledged/cancellable upload against a fake transport with a scripted `bufferedAmount`.
  (the real-daemon upload/download test is packages/cli/src/file-transfer-sdk-e2e.test.ts: cli depends on both client and server.)
```

---

## `Transport` interface (`transport.ts`)

The abstraction shared by direct WebSocket and relay transports — `DaemonClient` only ever talks
to this interface, never to a raw socket:

```ts
interface Transport {
  connect(url: string): Promise<void>; // resolves once the raw connection is open (pre-handshake)
  sendText(data: string): void;
  sendBinary(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  readonly isOpen: boolean;
  readonly bufferedAmount?: number; // bytes queued by send*() not yet on the wire; optional

  onMessage: ((data: string | ArrayBuffer | Blob) => void) | null;
  onClose: ((code: number, reason: string) => void) | null;
  onError: ((error: unknown) => void) | null;
}
```

`createWebSocketTransport(factory?: WsFactory)` — default direct-WebSocket implementation.
`factory` is an injectable `(url, protocols?) => AnyWebSocket` (tests, or a custom factory carrying
a bearer-password subprotocol — see `workbench`'s `lib/connection/connection-store.ts` for that pattern). With no
factory it uses the global `WebSocket` (browser/RN/Node ≥ 22). `connect()` forces
`ws.binaryType = "arraybuffer"` on the created socket (browsers/RN default to `"blob"`, which would
otherwise route every binary frame through `DaemonClient.handleIncoming`'s async `Blob.arrayBuffer()`
path — independent Blob decodes across messages have no guaranteed resolution order relative to
wire order, so a straggler could finish decoding after a later frame's, and for a chunked
file-transfer download that reordering let `FileTransferClient.dispatch()`'s `End`-frame handling
delete the stream's pending state before a late `Chunk` arrived, silently dropping it — real bug,
truncated downloaded/inline images with the bottom rows missing). Node `ws` always delivers
`Buffer`/`ArrayBuffer` synchronously regardless of this property. The `Blob` branch in `onmessage`
is dead in normal operation now; kept only as a defensive fallback for a `WebSocket`-like object
that ignores `binaryType`.

`createRelayTransport({ sessionId?, daemonPublicKey, factory?, connectTimeoutMs? })`
(`relay-transport.ts`) — implements the identical `Transport` interface over an E2EE relay,
protocol 2 (`swe/architecture/relay-protocol.md`). `connect(url)` dials the relay's own WebSocket
address (NOT the daemon's — build it from a pairing offer's `relay` info via `relayDialUrl()`),
sets `binaryType = "arraybuffer"`, sends `relay_client_connect { v: 2, sessionId }` (`sessionId`
defaults to `deriveRelaySessionId(daemonPublicKey)`, the id the daemon registers under), waits for
`relay_paired`, then runs `createClientChannel` (`@av-pi-studio/relay`) over the same socket with a
**fresh ephemeral** keypair. It resolves only once the channel's `ready` box has opened (`isOpen`
turns true then) — no app RPC (including `hello`) can cross the wire before. Text and binary are
channel records, each one binary WebSocket frame (no base64, no JSON wrapper); `onMessage`
delivers strings and `ArrayBuffer`s synchronously in wire order.

`connect()` never hangs: it settles within `connectTimeoutMs` (default 15 000, `RELAY_DEFAULTS`)
and the same transport can `connect` again after a close or a refusal (that is how `DaemonClient`
reconnects; each attempt opens a fresh socket and a fresh channel, and a late event from an
earlier attempt is ignored). A second `connect` while one is connecting or open rejects. A failed connect also calls `onClose` (once, code 1006) after rejecting, exactly like a failed direct WebSocket: `DaemonClient.connect()` only leaves `connecting` through `onClose`, so without it a refused client stays "connecting" and never retries. Every failure is a
`RelayConnectError` (`Error` subclass, `reason: RelayConnectReason`, user-facing `message`):
close 4102 → `daemon_offline`, 4103 → `daemon_unresponsive`, 4104 → `too_many_clients`, 4105 →
`daemon_outdated`, 4200 after pairing (the `ready` box failed) → `wrong_key`, connect limit →
`timeout` (socket closed), socket error/close with no close frame before `relay_paired` →
`relay_unreachable`, anything else (4100, other codes, unexpected frames) → `protocol_error`. A
refusal is an ordinary failed connect (no reconnect policy here). After connect, a channel failure
closes the socket with 4200 `channel_error`: `onError` gets the cause, then `onClose`; a close
forwarded from the daemon reaches `onClose` with its code and reason. `close()` fires `onClose`
once with the given code.

`Transport.bufferedAmount` is **optional**: bytes accepted by `sendText`/`sendBinary` but not yet
handed to the network. `createWebSocketTransport` returns the socket's `bufferedAmount` (`undefined`
when there is no socket); `createRelayTransport` returns its relay socket's `bufferedAmount` too —
the channel encrypts and writes synchronously, so that queue is exactly the ciphertext (no base64
inflation) still waiting to leave. A transport that cannot report it (the desktop app's Rust bridge,
any out-of-tree implementation) simply omits the property: `FileTransferClient.upload` then treats
it as never congested and does not pace. `DaemonClient.bufferedAmount` forwards it.

`parsePairingUrl(input)` (`pairing.ts`) parses a pairing URL's fragment
(`#offer=<base64>&host=...` or, for a relay-routed daemon, `#offer=<base64>&relay=<endpoint>
&relayTls=<0|1>`) into `{ publicKeyB64, publicKey, host? }` or `{ publicKeyB64, publicKey, relay:
{ endpoint, useTls } }` — `host` and `relay` are mutually exclusive, matching
`packages/cli/src/pairing.ts#buildPairingUrl`'s output. `publicKey` feeds `createRelayTransport`'s
`daemonPublicKey` directly; `relay` feeds `relayDialUrl()` + the transport's default session id.
Returns `null` (never throws) if no `offer` param is present — callers must treat that as "not a
valid pairing link," never fall back to an unauthenticated connection.

---

## `DaemonClient` (`daemon-client.ts`)

### Connection lifecycle states

`idle → connecting → open → closing → closed`

### Key methods

| Method                                  | Description                                                                                              |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `connect()`                             | Open the transport, complete the `hello`→`server_info` handshake. Resolves with the `ServerInfoPayload`. |
| `close(code?, reason?)`                 | Close the transport. There is no separate `disconnect()`.                                                |
| `request<T>(type, params?, timeoutMs?)` | Send a session RPC, await correlated response. Rejects with `RpcError` or `RpcTimeoutError`.             |
| `sendSession(message)`                  | Fire-and-forget session message (wrapped in a `session` envelope) — no response awaited.                 |
| `sendBinary(data)`                      | Send a raw binary frame (terminal/file-transfer) via the transport.                                      |
| `ping(timeoutMs?)`                      | Send a JSON `ping`, await the correlated `pong` (NOT RFC 6455 ping).                                     |
| `hasFeature(flag)`                      | `true` iff the last `server_info.features.<flag>` was truthy.                                            |
| `onSessionMessage(handler)`             | Subscribe to all inbound session messages. Returns unsubscribe fn.                                       |
| `onTerminalFrame(handler)`              | Subscribe to decoded inbound terminal binary frames. Returns unsubscribe fn.                             |
| `onFileTransferFrame(handler)`          | Subscribe to decoded inbound file-transfer binary frames. Returns unsubscribe fn.                        |
| `onStateChange(handler)`                | Subscribe to connection state transitions. Returns unsubscribe fn.                                       |
| `bufferedAmount`                        | The transport's unsent byte count; `undefined` when the transport does not report one.                   |
| `state`                                 | Current `ConnectionState`                                                                                |
| `serverId`                              | Server identity from the last `server_info`                                                              |
| `features`                              | Feature flags map from the last `server_info`                                                            |
| `serverCapabilities`                    | Capability map from the last `server_info`                                                               |

### Error types

| Class             | When                                                          |
| ----------------- | ------------------------------------------------------------- |
| `RpcError`        | Server replied with `rpc_error` for the correlated request    |
| `RpcTimeoutError` | No response within `rpcTimeoutMs`. Does NOT close the socket. |

### Constructor options (`DaemonClientOptions`)

```ts
{
  url: string;              // WebSocket URL (e.g. "ws://127.0.0.1:6767") — passed to transport.connect()
  clientId: string;         // Stable client identity sent in hello
  clientType: ClientType;   // "mobile" | "browser" | "cli" | "mcp" (closed enum)
  platform?: string;        // hello.platform, sent only when set; the desktop app sends "desktop" (with clientType "browser")
  protocolVersion?: number; // Defaults to PROTOCOL_VERSION = 1
  appVersion?: string;
  capabilities?: Record<string, boolean>; // CLIENT_CAPS flags to advertise
  transport?: Transport;    // Inject for tests or relay; defaults to createWebSocketTransport()
  rpcTimeoutMs?: number;    // Default RPC timeout; operation-level only, no socket teardown
  now?: () => number;       // Inject clock for deterministic tests
}
```

### Framing behaviour

- **Text frames**: parsed as `TopLevelEnvelope`. `ping` triggers an immediate `pong`. `session`
  envelopes are broadcast to all `onSessionMessage` subscribers. `status`/`pong` are handled
  internally (handshake resolution / liveness tracking).
- **Binary frames**: decoded first via `decodeTerminalFrame()`, then (if that fails) via
  `tryDecodeFileTransferFrame()` (both from `@av-pi-studio/protocol`), and broadcast to the matching
  `onTerminalFrame`/`onFileTransferFrame` subscribers.

---

## `PiStudioClient` (`pistudio-client.ts`)

High-level facade constructed over a `DaemonClient`:

```ts
const client = new PiStudioClient(daemonClient);
```

### Methods

| Method                        | Returns                          | Description                                                                                                     |
| ----------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `createAgent(req)`            | `Promise<{ agentId }>`           | `create_agent_request` RPC — resolves at acceptance, not when the first turn ends (see § Create and send answer at acceptance) |
| `agent(agentId)`              | `PiStudioAgentActions`           | Scoped handle for an existing agent                                                                             |
| `workspace(workspaceId)`      | `PiStudioWorkspaceActions`       | Scoped handle for a workspace                                                                                   |
| `providers`                   | `PiStudioProviderActions`        | List providers/models, refresh snapshot                                                                         |
| `onAgentUpdate(handler)`      | unsubscribe fn                   | Subscribe to all `agent_update` broadcasts                                                                      |
| `onWorkspaceUpdate(handler)`  | unsubscribe fn                   | Subscribe to all `workspace_update` broadcasts                                                                  |
| `listProviderAuth()`          | `Promise<ProviderAuthEntry[]>`   | `provider_auth_list_request` RPC                                                                                |
| `loginProvider(p, t, cb, o)`  | `Promise<{ ok, error? }>`        | Drives one login flow (see below)                                                                               |
| `logoutProvider(provider)`    | `Promise<{ stillConfigured }>`   | `provider_auth_logout_request` RPC                                                                              |
| `saveCustomProvider(input)`   | `Promise<ProviderCustomSaveResult>` | `provider_custom_save_request` RPC (`CUSTOM_PROVIDER_SAVE_TIMEOUT_MS` 45 s): adds, or with `provider` edits, a custom OpenAI-compatible provider; the daemon fetches the endpoint's model list. A refused or failed save is the result (`{ ok:false, error, message? }`), never thrown |
| `removeCustomProvider(p)`     | `Promise<ProviderCustomRemoveResult>` | `provider_custom_remove_request` RPC — removes the `models.json` entry and the stored key                      |
| `hasProviderAuthCapability()` | `boolean`                        | Whether the daemon advertised `providerAuth`                                                                    |
| `getViewerSettings()`         | `Promise<ViewerSettings>`        | `viewer_settings_get_request` RPC (sprint-073)                                                                  |
| `setViewerSettings(patch)`    | `Promise<ViewerSettings>`        | `viewer_settings_set_request` RPC — resolves to the EFFECTIVE post-merge document, never an echo of `patch`     |
| `onViewerSettingsUpdate(h)`   | unsubscribe fn                   | Subscribe to `viewer_settings_update` broadcasts                                                                |
| `getContextSettings()` / `setContextSettings(patch)` | `Promise<ContextCompactionSettings>` | `context_settings_request` / `context_settings_set_request` RPCs (`contextSettings`) — daemon-wide auto-compaction settings; set resolves to the EFFECTIVE values and rejects on out-of-range (`rpc_error invalid`) |
| `onContextSettingsUpdate(h)` | unsubscribe fn | Subscribe to `context_settings_update` broadcasts |
| `hasViewerSettingsCapability()` | `boolean`                       | Whether the daemon advertised `viewerSettings` — `false` means "every viewer takes its client default" (molecule off, others on), never "no viewers" |
| `hasDaemonUpdateCapability()`   | `boolean`                        | Whether the daemon advertised `daemonUpdate` |
| `getDaemonUpdateStatus()`       | `Promise<DaemonUpdateStatus>`    | `daemon_update_status_request` RPC |
| `checkDaemonUpdate()`           | `Promise<DaemonUpdateStatus>`    | `daemon_update_check_request` RPC, 30 s timeout (registry call) |
| `applyDaemonUpdate()`           | `Promise<{ ok; error? }>`        | `daemon_update_apply_request` RPC — a refusal (`not_available \| cannot_update \| in_progress`) resolves `{ ok: false, error }`, never throws |
| `setDaemonUpdateAutoCheck(b)`   | `Promise<DaemonUpdateStatus>`    | `daemon_update_set_auto_check_request` RPC — resolves to the new status |
| `onDaemonUpdateStatus(h)`       | unsubscribe fn                   | Subscribe to `daemon_update_status` broadcasts |
| `onAgentUiRequest(handler)`   | unsubscribe fn                   | Subscribe to `agent_ui_request` broadcasts (sprint-067, see § Extension UI)                                     |
| `onAgentUiResolved(handler)`  | unsubscribe fn                   | Subscribe to `agent_ui_resolved` broadcasts                                                                     |
| `respondToUi(id, response)`   | `Promise<AgentUiRespondResult>`  | `agent_ui_respond_request` RPC — returns, never throws, on a domain `not_found`/`unsupported`                   |
| `listAgentUi(agentId?)`       | `Promise<{ pending, surfaces }>` | `agent_ui_list_request` RPC — throws `AgentUiError` on failure                                                  |
| `extensionUiAvailable()`      | `boolean`                        | Whether the daemon advertised `extensionUi` — **not** `supportsExtensionUi()`, a different, provider-level flag |
| `hasSkillsCapability()`       | `boolean`                        | Whether the daemon advertised `skills` (sprint-075)                                                             |
| `listSkills()`                | `Promise<SkillsListResponse>`    | `skills_list_request` RPC — domain `{ok:false, error?}` returned, never thrown                                  |
| `setSkillEnabled(path, on)`   | `Promise<SkillsSetEnabledResponse>` | `skills_set_enabled_request` RPC — resolves the full post-mutation `{skills, packages}` document             |
| `setSkillCategories(source, enabled)` | `Promise<SkillsSetCategoriesResponse>` | `skills_set_categories_request` RPC (feature `skillCategories`; `enabled` maps category id → state) — resolves the full post-mutation `{skills, packages}` document |
| `removeSkill(path)`           | `Promise<SkillsRemoveResponse>`  | `skills_remove_request` RPC (sprint-076) — one top-level skill (`removePiPackage()` removes packages); `REMOVE_SKILL_TIMEOUT_MS` (660 s) timeout; domain `{ok:false, error?}` returned, never thrown |
| `updateAllSkills()`           | `Promise<SkillsUpdateAllResponse>` | `skills_update_all_request` RPC (sprint-076) — updates the Agent Skills skills only (`updateExtensions()` updates Pi packages); `UPDATE_ALL_SKILLS_TIMEOUT_MS` (660 s) timeout; resolves `results: ItemResult[]` (one `agent-skills` entry) plus `{skills, packages}` |
| `previewSkillSource(source)`  | `Promise<SkillsPreviewResponse>` | `skills_preview_request` RPC (sprint-077) — `PREVIEW_SKILL_SOURCE_TIMEOUT_MS` (150 s) timeout; `skills_repo`/`local_path` resolve the candidate picklist, `pi_npm`/`pi_git` resolve `{ok:false, error:"pi_package_source"}`; domain `{ok:false, error?}` returned, never thrown |
| `installSkills({source, skills?, replace?})` | `Promise<SkillsInstallResponse>` | `skills_install_request` RPC (sprint-077) — `INSTALL_SKILLS_TIMEOUT_MS` (660 s) timeout; `skills` is the picked names from a prior `previewSkillSource()` (meaningful for `skills_repo` only); a Pi package source is refused (`pi_package_source`); resolves `results: ItemResult[]` plus `{skills, packages}` |
| `listPiPackages()`            | `Promise<PiPackagesListResponse>` | `pi_packages_list_request` — every Pi package on the daemon host with `enabled` and `resources`; default timeout |
| `installPiPackage(source)` / `removePiPackage(source)` / `setPiPackageEnabled(source, on)` | `Promise<PiPackages…Response>` | `pi_packages_install_request` (the install field's text; the daemon parses it, `parsePiPackageSource`) / `_remove_request` / `_set_enabled_request` (`source` as listed); each resolves `{ok, error?, message?, packages}` (install/remove add `stderr?`), never thrown for a domain failure; `PI_PACKAGE_CHANGE_TIMEOUT_MS` (15 min) |
| `hasAgentTodosCapability()`   | `boolean`                        | Whether the daemon advertised `agentTodos` (sprint-079)                                                         |
| `listAgentTodos(agentId)`     | `Promise<AgentTodosSnapshot>`    | `agent_todos_list_request` RPC, default RPC timeout — throws `AgentTodosError` on `{ok:false}` or a malformed success (no `snapshot`, no `ok:false`); `code` carries the daemon's open-string `error` |
| `onAgentTodosUpdate(handler)` | unsubscribe fn                   | Subscribe to `agent_todos_update` broadcasts (any agent) — raw pushes, feed through `agent-todos-state.ts`     |
| `listExtensionPacks()` / `setExtensionPacks(slugs)` / `syncExtensionPacks()` | `Promise<…Response>` | `extension_packs_list_request` (every catalog pack, `syncInProgress`) / `extension_packs_set_request` (`sync` is the same request with no `packs` key); the last two answer after the sync (`EXTENSION_PACKS_SYNC_TIMEOUT_MS`); a pack dropped from the selection is uninstalled and reported under `removed` |
| `updateExtensions()`          | `Promise<ExtensionsUpdateResponse>` | `extensions_update_request` — the daemon runs `pi update --extensions` (every unpinned Pi package on its host) after any sync or other Pi package change in progress; answers once it has ended with `{ok, error?}` plus the list fields (`EXTENSIONS_UPDATE_TIMEOUT_MS`) |
| `onExtensionPacksChanged(handler)` | unsubscribe fn                | Subscribe to `extension_packs_changed` broadcasts (`reason`: `selection` when a selection was persisted, `sync` when a sync ended, `update` when an update of the Pi packages ended; from this client or another) — re-list to pick it up |
| `connection`                  | `DaemonClient`                   | Escape hatch to the underlying driver                                                                           |

### `PiStudioAgentActions` (from `agent(id)`)

`sessionStats()` through `lastAssistantText()` (sprint-037) mirror Pi built-in slash commands that
have a real Pi RPC equivalent (`/session`, `/compact`, `/new`, `/resume`, `/fork`, `/clone`,
`/name`, `/export`, `/model`, `/copy`) — see `packages/server/AGENTS.md`'s Agent subsystem section
for the full rationale (built-ins without an RPC equivalent, e.g. `/settings`/`/hotkeys`, have no
wire representation at all). Each resolves to the RPC's `payload` object directly (`DaemonClient`
unwraps `{type, requestId, payload}` responses to just `payload`), matching every other typed
method on this facade.

`compact()` passes `COMPACT_TIMEOUT_MS` (10 min, exported from `pistudio-client.ts`) as its RPC
timeout instead of `DaemonClient`'s 30 s default — summarising a large context routinely outlasts
30 s, and the daemon holds the request open for the whole compaction (sprint-074). A timeout still
fails only that call (`RpcTimeoutError`; the socket stays up). The daemon rejects the request with
`busy: …` when the agent is running or already compacting; the payload carries
`estimatedTokensAfter`.

`removeSkill()`/`updateAllSkills()` (sprint-076) similarly pass `REMOVE_SKILL_TIMEOUT_MS` and
`UPDATE_ALL_SKILLS_TIMEOUT_MS` (660 s each) — the daemon bounds each spawned `skills` CLI
process at 600 s (`swe/architecture/pi-resource-management.md` § Timeouts), so the SDK timeout is
set comfortably above that per-spawn bound.

`previewSkillSource()`/`installSkills()` (sprint-077) similarly pass `PREVIEW_SKILL_SOURCE_TIMEOUT_MS`
(150 s) and `INSTALL_SKILLS_TIMEOUT_MS` (660 s) — the daemon bounds its own clone/fetch spawn at
120 s for preview and its `skills add` spawn at 600 s for install, so each SDK
timeout is set above the corresponding daemon-side bound. `detectSkillSource` (the pure
npm/git/skills-repo/local-path classifier) is re-exported from `pistudio-client.ts` — sourced from
`@av-pi-studio/protocol`'s `source-detect.ts` — purely for the web client's install dialog to
classify a pasted source string client-side before calling `previewSkillSource()`; the daemon
always re-runs detection authoritatively and never trusts a client-sent `kind`.

**Per-request timeouts.** `DaemonClient` applies `DEFAULT_RPC_TIMEOUT_MS` (30 s) to every request
that does not name its own;
`request(type, params, timeoutMs)` is the only way to lengthen one, and no app raises the default for
a whole connection. A request that can legitimately take longer names a constant exported from
`pistudio-client.ts`, set above the daemon's own bound for that work (the table-driven test in
`pistudio-client.test.ts` pins method → timeout):

| Constant | Value | Requests |
| --- | --- | --- |
| `COMPACT_TIMEOUT_MS` | 10 min | `compact()` |
| `SHAKE_TIMEOUT_MS` | 5 min | `shake()` (the daemon closes the agent's Pi process and waits for its exit before it writes the session file; no model call) |
| `SESSION_START_TIMEOUT_MS` | 150 s | requests that may spawn the agent's Pi process first: `resume()`, `importAgentSession`, `fork()`, `forkMessages()`, `clone()`, `listCommands()` (daemon bound: 60 s per Pi request) |
| `PI_COMMAND_TIMEOUT_MS` | 90 s | one slow Pi command: `interrupt()`, `newSession()`, `switchSession()` |
| `EXTENSION_PACKS_SYNC_TIMEOUT_MS` | 15 min | `setExtensionPacks()`, `syncExtensionPacks()` (the response follows the sync; `opts.timeoutMs` overrides) |
| `EXTENSIONS_UPDATE_TIMEOUT_MS` | 15 min | `updateExtensions()` (600 s daemon bound, after any sync it queues behind; `opts.timeoutMs` overrides) |
| `REMOVE_SKILL_TIMEOUT_MS` / `UPDATE_ALL_SKILLS_TIMEOUT_MS` / `PREVIEW_SKILL_SOURCE_TIMEOUT_MS` / `INSTALL_SKILLS_TIMEOUT_MS` | 660 s / 660 s / 150 s / 660 s | the skills requests above |
| `PI_PACKAGE_CHANGE_TIMEOUT_MS` | 15 min | `installPiPackage()`, `removePiPackage()`, `setPiPackageEnabled()` (600 s daemon bound per spawn, after any sync, update or other package change it queues behind) |
| `WORKTREE_TIMEOUT_MS` | 10 min | `create_pistudio_worktree_request`, `pistudio_worktree_archive_request` (`git worktree add` plus the project's `setup`/`teardown` commands, no daemon-side bound). No facade method sends them; the CLI passes the constant to `request()` |

Everything else keeps the default: `createAgent`/`send` answer at acceptance, `daemon_update_apply_request`
answers when the update is started, `provider_auth_login_request` answers with the flow id, and binary
file transfers are not bounded by the request timeout. A timeout fails only that call
(`RpcTimeoutError`); the socket stays up.

| Method                         | RPC                                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `send(prompt, opts?)`          | `send_agent_prompt` — resolves `{ agentId }` at acceptance, not when the turn ends (see § Create and send answer at acceptance)                                                                                    |
| `waitForIdle(opts?)`           | no RPC of its own: subscribes, then reads `list_agents_request` — resolves `{ status: "idle" \| "error" \| "closed" }` (see § Create and send answer at acceptance)                                                |
| `interrupt()`                  | `interrupt_agent`                                                                                                                                                                                                   |
| `steer(message, opts?)`        | `steer_agent_request` — inject into a live turn (after current tool calls)                                                                                                                                          |
| `retractSteer(messageId)`      | `steer_retract_request` (`steeringControls`) — take a queued message back; `ok: true` returns its `text`/`images`, `ok:false` `reason: "not_queued"` |
| `forceSteer(messageId?)`       | `steer_force_request` (`steeringControls`) — cancel the running turn and send the queued message (no id = the oldest) now; waits up to `PI_COMMAND_TIMEOUT_MS` |
| `followUp(message, opts?)`     | `follow_up_agent_request` — queue for after the agent stops                                                                                                                                                         |
| `update(patch)`                | `update_agent` (model/thinking/features/title/labels)                                                                                                                                                               |
| `resume()`                     | `resume_agent`                                                                                                                                                                                                      |
| `archive()`                    | `archive_agent` (soft-delete — keeps the record, can resume)                                                                                                                                                        |
| `delete()`                     | `delete_agent` (hard delete — no trace, cannot resume)                                                                                                                                                              |
| `onUpdate(handler)`            | Subscribe to `agent_update` for this agent only                                                                                                                                                                     |
| `timeline.fetch(opts?)`        | `fetch_agent_timeline_request` — **one bounded page** (≤ `limit`, server default 200); refetch from `endCursor` while `hasNewer` to get the whole history                                                           |
| `timeline.subscribe(handler, opts?)` | Receive this agent's `agent_stream` events — `handler(event, meta)`, `meta.timestamp`/`meta.seq` forward the daemon-stamped row metadata. Returns `{ ready, unsubscribe }`; see § Agent stream subscriptions |
| `sessionStats()`               | `agent_session_stats_request` (`/session` — tokens/cost/context-window usage)                                                                                                                                       |
| `shake()`                      | `agent_shake_request` (`contextShake`) — replace heavy old content with placeholders, no model call; resolves `{outcome: "shaken" \| "nothing_to_shake", tokensBefore, shakeId?, estimatedTokensAfter?, regions?}`; `rpc_error` `busy` while running/compacting; waits up to `SHAKE_TIMEOUT_MS` |
| `compact(customInstructions?)` | `agent_compact_request` (`/compact`)                                                                                                                                                                                |
| `newSession()`                 | `agent_new_session_request` (`/new`)                                                                                                                                                                                |
| `switchSession(sessionPath)`   | `agent_switch_session_request` (`/resume`)                                                                                                                                                                          |
| `fork(entryId)`                | `agent_fork_request` — forks into a NEW session: resolves `{text, agent, images?}` (`agent` = the new session's list entry); the source is untouched; `rpc_error` codes `not_found`/`busy`/`not_forkable`/`invalid_entry`                                                                                                                                                                                      |
| `forkMessages()`               | `agent_fork_messages_request` (fork picker)                                                                                                                                                                         |
| `clone()`                      | `agent_clone_request` (`/clone`)                                                                                                                                                                                    |
| `setSessionName(name)`         | `agent_set_session_name_request` (`/name`)                                                                                                                                                                          |
| `exportHtml(outputPath?)`      | `agent_export_html_request` (`/export`)                                                                                                                                                                             |
| `setModel(provider, modelId)`  | `agent_set_model_request` (`/model` set)                                                                                                                                                                            |
| `cycleModel()`                 | `agent_cycle_model_request` (`/model` cycle)                                                                                                                                                                        |
| `lastAssistantText()`          | `agent_last_assistant_text_request` (`/copy`)                                                                                                                                                                       |
| `listCommands()`               | `agent_list_commands_request` (sprint-040 — command discovery: extension commands, prompt templates, skills from Pi's `get_commands`; disjoint from the sprint-037 slash commands above, no Pi built-in equivalent) |
| `setThinking(level)`           | `agent_set_thinking_request` (sprint-070 — resolves to the EFFECTIVE, possibly Pi-clamped level; gate on the `thinkingLevels` server feature flag) |
| `listThinkingLevels()`         | `agent_thinking_levels_request` (sprint-070 — live sessions only; drafts read the model catalogue) |

### Agent stream subscriptions (`timeline.subscribe`, `agent-stream.ts`, sprint-166)

The daemon sends an agent's `agent_stream` frames only to the sessions that subscribed to it
(`agent_stream_subscribe_request`); `timeline.subscribe` does that, so a connection that never calls it
receives no stream (`agent_update`, `agent_ui_*` still go to every session, which is
why `waitForIdle` needs no subscription).

```ts
const subscription = client.agent(id).timeline.subscribe(handler, {
  limit: 100,                                  // rows wanted in snapshots; default 0 (live only), max 500
  known: { timelineId, seqEnd },               // what the caller holds; a match answers `unchanged` (no snapshot)
  onSnapshot: (s) => {},                       // { timelineId, items, seqStart, seqEnd, hasOlder }
});
await subscription.ready;                      // rejects with AgentStreamError (code `not_found` | `too_many_subscriptions`)
subscription.unsubscribe();
```

- One `AgentStreamHub` per `DaemonClient` (a `WeakMap`, so every `PiStudioClient` over it shares it) holds one
  daemon subscription per agent. The first local subscriber, and any subscriber that passes `onSnapshot`,
  sends a request (`limit` = the largest among the agent's local subscribers, `known` = that subscriber's);
  the others share the existing subscription. A subscriber's snapshot is delivered before any later frame
  and only to the subscriber whose request it answers, or to every `onSnapshot` subscriber for a
  resubscription. A snapshot holds as many rows as the largest local `limit`.
- The hub remembers `{ timelineId, seqEnd }` per agent from answers and frames. When the connection opens
  again (the same client, a new daemon session) it subscribes again with that as `known`: `unchanged`
  calls no `onSnapshot`, a page calls each. A frame whose `seq` is not above the remembered one is
  dropped; a frame without `seq` (live-only) passes.
- A subscription made while the connection is not open is requested when it opens. A refused request (or an
  `RpcError`/timeout) rejects `ready` of the subscribers waiting on it and removes them: the handler never
  fires. A refusal of a resubscription (the agent was archived meanwhile) leaves settled subscribers in
  place and silent. `ready` is never an unhandled rejection when unread.
- The last `unsubscribe` of an agent sends `agent_stream_unsubscribe_request` (best effort; skipped while
  the connection is down: its session is gone with it).
- `timeline.fetch` returns `timelineId` and `hasOlder` with each page (the protocol's `FetchAgentTimelineResponse`).

### Create and send answer at acceptance; `waitForIdle` (sprint-152)

`createAgent` and `agent(id).send` resolve `{ agentId }` as soon as the daemon has _accepted_ the
request — the agent exists, its busy claim is taken, its status is `running` — not when the turn
ends (`create_agent_response` / `agent_prompt_response`, `payload: { agentId }`; the old
`status: "idle"` is gone). The answer comes before any event of the turn. The turn runs on after
it and ends in stream rows (`timeline.subscribe` — the daemon sends no stream to a connection that did not subscribe; a failure is a `turn_failed` row) and exactly one
`agent_update` with status `idle` or `error`, broadcast to every session. A refusal is an
`RpcError` (message `busy: …` or `unknown agent: …`) and means nothing started — including a send
made after the previous answer but before that `agent_update`. There is no turn id: one turn runs
per agent at a time, so the next settle after an accepted send belongs to that send.
`AgentHandle.run`, the alias of `send`, is removed.

`agent(id).waitForIdle({ timeoutMs?, signal? })` (`agent-wait.ts`) is the one way to wait for that
settle. It resolves `{ status: "idle" | "error" | "closed" }`:

- **Subscribes before it reads.** It subscribes to the session stream (`agent_update`,
  `agent_archived`, `agent_deleted`) and to state changes first, then reads the agent's current
  status with `list_agents_request`, and resolves at once when the agent is not `running` or
  `initializing`. A settle that arrives while the read is in flight is not missed: whichever says
  "settled" first wins and the other is ignored. Call it after `send`/`createAgent` has answered —
  the agent is `running` from that answer on, so a read of `idle` or `error` means the turn already
  ended.
- **`closed`** — the agent was archived or deleted, or the listing (which leaves archived agents
  out) does not hold it, so an id the daemon never knew resolves `closed` too. Archiving a running
  agent ends its turn as well; the first notice to arrive wins (against the dev daemon it was the
  turn's `agent_update idle`).
- **Rejects**, with every listener and the timer removed: `WaitForIdleTimeoutError` (`agentId`,
  `timeoutMs`; the agent keeps running; `timeoutMs` omitted or 0 means no limit), a `DOMException`
  named `AbortError` (also for a signal that is already aborted — nothing is sent),
  `WaitForIdleConnectionClosedError` (the connection closed, also while the read was in flight;
  whether the turn settled is unknown), and the status read's own error (`RpcError`,
  `RpcTimeoutError`).
- The decisions are pure (`settledStatusOf`, `settledByMessage`, `settledByListing`) and tested on
  their own; `waitForAgentIdle(daemon, agentId, opts)` is exported for a caller that holds a
  `DaemonClient` but no handle.

### `PiStudioProviderActions` (from `providers`)

| Method                 | RPC                                                                                                                | Return                                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `listProviders()`      | `list_providers`                                                                                                   | `unknown`                                                                                                                               |
| `listModels(provider, opts?: { agentId?, refresh? })` | `list_provider_models`                                                                                             | `Promise<ListProviderModelsResponse>` (sprint-043 — `agentId` answers from that agent's live process when it has one, re-read first when `models.json`/`auth.json` changed, else a fresh discovery; `refresh` first syncs custom providers' endpoints, throttled daemon-side, for a user opening a picker; see `packages/server/AGENTS.md` § Model discovery) |
| `refreshSnapshot()`    | `providers.snapshot.refresh.request` (one of the rare dotted-name RPCs — see root `AGENTS.md` § Protocol overview) | `unknown` (no daemon handler registered yet)                                                                                            |

`ListProviderModelsResponse` (`{ type, requestId, provider, models: ProviderModel[] }`) and
`ProviderModel` (`{ id, label?, description?, provider? }`) are exported from `pistudio-client.ts`.
`ProviderModel.provider` is the model's OWN underlying LLM provider (e.g. `"anthropic"`, threaded
through from Pi's `Model` object) — REQUIRED by `AgentHandle.setModel(provider, modelId)`'s
`provider` argument, and a completely different value from `ListProviderModelsResponse.provider`
above (the pi-studio `AgentClient` id). Conflating the two was a real shipped bug: passing `"pi"`
to `setModel` made every `agent_set_model_request` fail server-side with `"Model not found:
pi/<modelId>"`. Since sprint-070 `ProviderModel` also carries optional `reasoning` +
`thinkingLevels` (the Pi adapter's per-model derivation) so a draft's thinking selector can offer
the right levels with no live session, and `ResolveDefaultModelResponse` carries optional
`thinkingLevel` (the `--no-session get_state`'s fresh default). Like the RPC itself, both types
exist only in this package — no `packages/protocol` schema backs them, matching
`list_providers`/`list_agents_request`'s untyped-ad-hoc-RPC convention.

### Provider auth (`loginProvider`, sprint-065)

`loginProvider(provider, authType, callbacks, opts?)` drives one Pi login flow over the
`provider_auth_*` RPC family, hiding flowId/promptId correlation. Only one flow may be active per
client; a second call rejects locally without sending anything. Key behaviours, each of which has a
regression test in `pistudio-client.test.ts`:

- **Subscribes before requesting.** The daemon starts Pi's flow while handling the login request, so
  an `auth_url` or `prompt` can arrive before the response carrying `flowId` is processed. Events are
  buffered until the flowId is known — written the natural way (await, then subscribe) the first
  prompt is silently dropped and the caller waits forever.
- **`callbacks.prompt(prompt)`** returns the answer; `callbacks.onEvent(event)` receives the
  `notify`-sourced events (`info`/`auth_url`/`device_code`/`progress`, plus unknown future kinds).
  `prompt`, `prompt_cancelled` and `done` are consumed by this driver and never reach `onEvent`.
- **`ProviderAuthPromptUi.signal` aborts when that prompt is retired** — the callback-wins race, or
  the flow ending. This is the _only_ notice a view gets: `prompt_cancelled` rejects the driver's
  internal race and the promise the view returned is discarded, so nothing else tells it the
  question is gone. A view that ignores it leaves a dead `manual_code` input on screen (real bug,
  fixed in sprint-065/task-005).
- **`opts.signal`** cancels the whole flow server-side; a socket drop settles
  `{ ok: false, error: "connection_lost" }` rather than hanging; events for a stale flowId are
  dropped; every subscription is released exactly once when the flow settles. This guarantee used
  to have a gap: a `respond`/`provider_auth_respond_request` RPC that timed out (the daemon peer
  unreachable but the client's own socket never closing — e.g. the daemon dying behind a relay,
  where the client's WS to the relay itself stays open) left `handleProviderAuthPrompt`'s catch
  block firing a best-effort `provider_auth_cancel_request` and swallowing the outcome, never
  calling `settleProviderAuthFlow` — the dialog hung forever with no error, discovered live during
  sprint-065/task-007's relay-path kill-mid-flow verification. Fixed: that catch now settles
  `{ ok: false, error: "connection_lost" }` unconditionally (the best-effort cancel still fires
  alongside, but the flow's own promise no longer waits on it). Bound by the client's default
  `rpcTimeoutMs` (30 s; the workbench keeps it — nothing sets a long app-wide value). The login
  request itself is answered at once with `{flowId}` and the flow runs on pushed events, so a login
  that takes minutes never waits on an RPC (tested with fake timers). A daemon that stops answering
  is reported by the next RPC's timeout after 30 s, not half an hour. That was
  written against relay protocol 1, which had no peer-liveness signal. Under protocol 2 a dead
  daemon data socket closes the client's paired socket (relay forwards the close, or
  `4108 ping_timeout`/`4109
  peer_closed`), so a relay-mediated daemon death now reaches `onClose` promptly.

### `importAgentSession(daemon, args)` (named export)

Sends `import_agent_session` RPC — not agent-scoped. Uses `SESSION_START_TIMEOUT_MS` (see § Per-request timeouts).

### Extension UI facade surface (`agent_ui_*`, sprint-067)

Consumes the daemon's `agent_ui_*` wire family (sprint-066, `swe/features/extension-ui-rpc.md`) —
the five members in the table above, plus supporting types/guards, all on `pistudio-client.ts`:

- **`AgentUiEventMeta`** — `{ receivedAt: number }`, a **local** clock reading stamped by the SDK
  when `onAgentUiRequest` delivers a push. Deliberately unlike `AgentStreamEventMeta`'s daemon
  `timestamp`/`seq`: the daemon may run on another host, and `receivedAt` exists specifically so
  the reducer's timeout display can reason about cross-host clock skew instead of trusting it.
- **Error convention splits, deliberately.** `respondToUi` _returns_ `AgentUiRespondResult`
  (`{ ok: true } | { ok: false, reason }`) — a `not_found` (another client answered first) is the
  _normal_ outcome of a multi-client broadcast race, not exceptional. `listAgentUi` _throws_
  `AgentUiError` — a failed snapshot has no benign meaning. `reason`/the error message forward the
  daemon's string **verbatim**, never relabelled (`not_found` covers answered-elsewhere, a bogus
  id, and an already-swept agent alike — the client has no way to distinguish them and must not
  assert it does).
- **Four guards**, exported: `isAgentUiRequest`/`isAgentUiResolved` narrow the two subscriptions
  (mirrors `isProviderAuthFlowEvent`'s structural-check style). `isAgentArchived`/`isAgentDeleted`
  narrow the **real** `sessionMessageSchema` union members `agent_archived`/`agent_deleted` — **not**
  part of the `agent_ui_*` family, but exported here because `agent-ui-controller.ts` needs them for
  pruning (see below) and a third narrowing copy in a future renderer is worth pre-empting.
  **Deliberately not `onAgentUpdate`**: `AgentManager.archiveAgent`/`deleteAgent`
  (`packages/server`) call `broadcastArchived`/`broadcastDeleted` exclusively and never the
  `agent_update`-emitting path, so `onAgentUpdate` (which filters `type === "agent_update"`) can
  never see an archive or delete — verified against source, not assumed.
- **`extensionUiAvailable()` is deliberately not named `supportsExtensionUi()`** — that name is
  already the _provider_ capability flag (`protocol/src/provider-manifest.ts`, "this provider
  forwards UI events to the daemon"), a different question from "does this daemon speak the
  `agent_ui_*` RPC family at all."

## Extension UI state + controller (`agent-ui-state.ts` + `agent-ui-controller.ts`, sprint-067)

The client-side consumer of the family above. **Nothing in this repo renders any of it yet** —
this is infrastructure only; a sibling scope owns rendering. Two modules, split on purity:

**`agent-ui-state.ts` — pure, no DOM/timers/I/O/logging.** `reduce(state, action) → { state,
effects }`; every transition returns a new `AgentUiState` (`{ pending, surfaces, resolved }`, all
`Record`s) and a list of effects to _perform elsewhere_, never performs them itself.

- **Routing is by wire predicate, never a `method` table**: `expectsResponse` → dialog;
  `surfaceKey && removed` → delete a surface; `surfaceKey` → upsert a surface; otherwise →
  transient (`method` matters only _within_ the transient category, to pick `notify` vs
  `set_editor_text`). An unrecognised dialog method still enters `pending` (method verbatim, no
  unknown flag — dropping it would wedge the agent's turn); an unrecognised transient produces
  **zero** effects, which is itself the "unknown method" signal the controller reports.
- **`snapshot` replaces `pending`/`surfaces` wholesale, never merges** — the daemon composes it
  from state that postdates every broadcast already sent on the one ordered socket, so it is
  authoritative. `resolved` passes through untouched instead (see below — the daemon has nothing
  to re-serve there). `disconnected` sets every pending entry `answerable: false`; only a following
  `snapshot` sets it back `true` (a one-way door without that round-trip).
- **Timeouts are displayed, never acted on.** `remainingMs(entry, now)` is a pure countdown; no
  action anywhere in this module dismisses/expires an entry — only a real `ui_resolved` moves one
  from `pending` to `resolved` (Pi auto-resolves its own timed dialogs; two clients racing
  independent expiry logic would diverge from each other and from the agent).
- **Resolved dialogs are retained, not discarded** (sprint-067/task-005): `ui_resolved` moves the
  entry into `resolved` (keyed by `requestId`, same as `pending`) instead of deleting it — a
  resolved card collapses in place and stays for the life of the page, at its **original**
  `createdAt` (no `resolvedAt` field exists), so merging `pendingForAgent`/`resolvedForAgent` by
  that key never reshuffles a list when one entry resolves. `resolved` is page-lifetime state: it
  survives `snapshot`/`disconnected` (the daemon has no resolved history to re-serve, unlike
  `pending`) and is dropped only by `agent_removed` or a page reload. Bounded per agent by
  `RESOLVED_HISTORY_LIMIT` (`50`) — insertion past the cap evicts that agent's oldest entry by the
  same `createdAt`/`requestId` ordering the selectors use; other agents are never touched by one
  agent's eviction.
- **`respond_sent`/`respond_failed` track an in-flight `respond` for the pressed-control spinner**
  (task-005) — `respond_sent` sets `pending[id].submitting: true` (and `submittedAnswer`, see
  below); the entry stays in `pending` throughout — only `ui_resolved` ever resolves it, never a
  successful RPC by itself (no optimistic resolution). `respond_failed` clears `submitting`/
  `submittedAnswer` on a still-pending entry — this is what stops a lost first-answer-wins race
  (an RPC that resolves `{ ok: false }`) from leaving a spinner running forever, since a
  `not_found` response is followed by no broadcast to the losing client.
- **`select`/`confirm` answers are retained for display; `input`/`editor` answers never are — a
  storage rule, not routing** (the module's one other `method` read, alongside the transient-effect
  switch). `input`/`editor` resolve to free text the user typed, and an extension asking for a
  secret (an API token, say) is an expected, documented case, so the submitted value must be
  **unrepresentable** in this module's state for those two methods — not merely unrendered by
  convention. `submittedAnswer`/`resolved[id].answer` (`{ value?, confirmed? }`) are populated only
  for `select`/`confirm`; every other method (including unrecognised ones) leaves both fields
  entirely absent, not merely empty.
- Selectors (`pendingForAgent`, `pendingByAgent`, `surfacesForAgent`, `resolvedForAgent`,
  `remainingMs`) are all pure and stably ordered. `resolvedForAgent` uses the same
  `createdAt`/`requestId` comparator as `pendingForAgent`, by design (see the merge property above).
- `statusSurfaces(state, agentId)` and `widgetSurfaces(state, agentId, placement)` read the retained
  `setStatus`/`setWidget` surfaces for display (extension-surfaces.md): status entries
  `{surfaceKey, statusKey, text}` sorted by `statusKey` (as Pi's TUI footer sorts them); line widgets
  `{surfaceKey, widgetKey, lines, placement}` of one `placement` (`aboveEditor`, also for a missing or
  unknown value, or `belowEditor`) sorted by `widgetKey`. The `notify` effect carries the request's
  `createdAt` so a client can place it in a transcript.

**`agent-ui-controller.ts` — the impure wiring layer**, `createAgentUiController(client, opts?) →
{ getState, subscribe, respond, resync, dispose }`. Owns everything a consumer would otherwise get
wrong:

- **Subscribe-then-list rehydration**: attaches `onAgentUiRequest`/`onAgentUiResolved` (queueing
  while a `listAgentUi()` is in flight) before ever calling `listAgentUi()`. On the response:
  dispatch `snapshot`, **discard** every queued dialog/surface event (already reflected in the
  snapshot by ordered-delivery), **replay** only queued transients (genuinely new — nothing retains
  them).
- **Automatic reconnect, never left to the consumer** — subscribes to `client.connection.onStateChange`
  itself; `"open"` re-triggers `resync()` (re-checking `extensionUiAvailable()`, since the daemon
  may have been upgraded). A generation counter guards overlapping `resync()` calls: only the
  response matching the latest attempt commits.
- **Agent-lifecycle pruning off `agent_archived`/`agent_deleted`** (via `isAgentArchived`/
  `isAgentDeleted` above), never `onAgentUpdate` — see those guards' own note.
- **`respond` dispatches `respond_sent` before the RPC, `respond_failed` only on a domain failure**
  (task-005) — still no optimistic _resolution_: the entry leaves `pending` only when a real
  `agent_ui_resolved` broadcast arrives, but `submitting` flips synchronously so a pressed control
  can render a spinner immediately, before the round-trip completes.

Tests: `agent-ui-state.test.ts` (pure, no jsdom), `agent-ui-controller.test.ts` (against
`test-support/scripted-daemon.ts`'s shared harness), plus a cross-package E2E against a **real**
dev daemon over a real WebSocket in `packages/cli/src/agent-ui-sdk-e2e.test.ts` (sprint-067/
task-004 — lives in `cli` because `client` and `server` have no dependency edge in either
direction; `cli` is the only package that already depends on both).

---

## `ReconnectionManager` (`reconnect.ts`)

Drives automatic reconnect after socket drop:

- Exponential backoff with configurable `initialDelayMs`, `maxDelayMs`, `factor`, `jitter`,
  `maxAttempts` (default `Infinity`).
- On each attempt: calls `daemonClient.connect()` which re-issues the full `hello` handshake.
- Fires `onReconnected(handler)` after success; `onReconnectFailed(handler)` on error.
- All timer/RNG dependencies are injectable for deterministic tests (`workbench`'s
  `connection-store.ts` injects Worker-backed timers — sprint-050 — so backoff scheduling keeps
  accuracy in a hidden/throttled tab).
- `reconnectNow()` (sprint-050) — cancel any pending backoff timer and attempt a reconnect
  immediately, resetting the attempt counter to 0 first. No-op unless `start()`ed and not already
  `stop()`ed, no-op while a reconnect attempt is in flight, no-op unless the daemon is currently
  `closed` (covers `open`/`connecting`/`closing`/`idle` in one guard). A successful forced
  reconnect notifies `onReconnected` with `attempt: 0` — the convention that distinguishes it from
  a ladder attempt (always ≥ 1). A forced attempt that fails re-enters the normal failure path,
  which restarts the ladder at rung 1. Exists so an external resume signal (tab became visible, OS
  reports network back — see the workbench's `host.connection.onResume` and `lib/connection/resume-handler.ts`) can bypass a
  throttled backoff delay. `scheduleReconnect()` is single-armed (at most one pending timer at a
  time) so `reconnectNow()`'s `clearTimer` call is always authoritative.
- `isActive` — whether `start()` was called and `stop()` was not. A client whose first `connect()`
  failed was never `start()`ed, so it has no ladder and `reconnectNow()` is a no-op for it; the
  workbench's resume handler reads this to connect again instead (`resume-action.ts`).

```ts
const mgr = new ReconnectionManager(daemonClient, opts);
mgr.onReconnected(({ attempt, serverId }) => { … }); // attempt === 0 → forced via reconnectNow()
mgr.start();         // arm; auto-reconnects on state → "closed"
mgr.reconnectNow();  // bypass the pending backoff delay and retry now
mgr.stop();          // disarm
```

---

## `TerminalStreamRouter` (`terminal-stream-router.ts`)

Demuxes inbound binary terminal frames by `slot` to per-slot callback sets, and encodes outbound
input/resize:

```ts
const router = new TerminalStreamRouter(daemonClient);
router.start();                                   // begin routing (idempotent)
const unsub = router.subscribeSlot(slot, {
  onOutput: (data) => { … },                      // opcode Output
  onSnapshot: (data) => { … },                     // opcode Snapshot (sent on (re)subscribe)
  onRestore: (data) => { … },                      // opcode Restore (reflowable/mode-gated)
});
router.hasSlot(slot);                             // true iff a subscriber is registered
router.sendInput(slot, bytes);                    // opcode Input = 0x02
router.sendResize(slot, rows, cols);              // opcode Resize = 0x03
router.stop();                                    // stop routing; subscribers retained
```

A frame for a slot with no registered subscriber is silently dropped.

---

## `FileTransferClient` (`file-transfer-client.ts`)

Mirrors `TerminalStreamRouter`'s inbound-frame-routing shape, but a transfer is a one-shot
request/response rather than a persistent per-slot subscription:

```ts
const files = new FileTransferClient(daemonClient);
files.start(); // begin routing (idempotent)
const { bytes, fileName, mimeType, totalBytes, mtimeMs, offset } = await files.download(path, {
  offset, length, ifUnchanged, signal, onProgress, // all optional
}); // the range (default: the whole file) collected into one buffer
await files.downloadTo(path, (chunk) => write(chunk), { offset, length, ifUnchanged, signal, onProgress });
// streams each Chunk to a synchronous sink in wire order, keeping none; resolves with
// { fileName?, mimeType?, totalBytes, mtimeMs, offset, length } after End
await files.upload(path, source, { onProgress, signal }); // options: `UploadSendOptions` (downloads: `DownloadOptions`)
// source: Uint8Array | Blob | AsyncIterable<Uint8Array>. Requests an upload stream (server keys it
// by a fresh transferId), then pushes Begin → Chunk* → End frames the server writes to `path`
// (creates parent dirs, overwrites any existing file — no confirmation server-side; callers must
// confirm before calling). A bare `Uint8Array` call (no options) behaves as before.
files.stop(); // stop routing; pending downloads and uploads are rejected
```

- **Stream ids come from the protocol's shared pool** (`nextFreeSlot`/`SLOT_SPACE`) and are
  recycled when a transfer ends — including when its request rejects, which streams no `End`.
  The frame header spends one byte on the id, so the old `nextStream++` emitted 256 on the 256th
  download of a connection and every download after that died in the codec.
- **`downloadTo` is a byte-range download by path, answered before it streams.** It requires
  `server_info.features.fileDownloadRanges` and otherwise rejects *before sending anything* with a
  message naming the feature and saying the daemon must be updated (it never falls back to the old
  token flow, which the daemon no longer serves). The request is
  `file_download_request { path, stream, offset?, length?, ifUnchanged? }`; the daemon replies
  `file_download_response` FIRST (`ok:false` + `error` code → reject with that code, id released) and
  `Begin → Chunk* → End` (or one `Error`) follow on the stream. The stream id is registered
  **before** the request is sent, so a fast daemon's frames find it. The result
  `{ fileName?, mimeType?, totalBytes, mtimeMs, offset, length }` comes from the `Begin` frame (in-band
  and ordered), not from the response — `Begin` can be dispatched before the response's promise
  continuation runs. `download(path, options?)` is `downloadTo` collecting the range into
  `bytes` (result also carries `totalBytes`, `mtimeMs`, `offset`).
- **`sink` is synchronous and chunks are not retained.** Dispatch stays synchronous and in wire
  order (see § `Transport`: out-of-order handling truncated downloads), so the sink cannot make the
  daemon wait; a consumer that must (writing to disk) buffers, or paces itself by requesting ranges
  one after the other. A sink or `onProgress` that throws aborts the download (cancel request,
  rejects with that error). `onProgress(received, length)` is monotonic, ends at the range length
  (an empty range reports `(0, 0)`), and an `End` short of the announced length rejects.
- **Abort holds the id until the daemon is done with it.** `signal` aborting rejects with an
  `AbortError` at once and sends `file_download_cancel_request { stream }`; frames still arriving
  for the stream are ignored. The id is released on a terminal frame (the daemon sends `Error`
  `cancelled`), on a refused request, or on a `not_found` cancel — not earlier, or a reused id
  would receive the dead transfer's `cancelled`. **A request that times out is cancelled the same
  way** (it rejects with the `RpcTimeoutError`): the daemon may still accept it and stream, so the
  id is not freed under it. Because `DaemonClient` drops the answer of a timed-out request, the
  client watches session messages for that request's late refusal, which no frame follows, and
  frees the id on it. A request answered with an `rpc_error` frees the id at once.
  `pendingDownloads` counts ids still held. A
  closed/closing connection (watched only while a download is pending, so an idle client holds no
  listener) and `stop()` reject every download and free every id.
- **Resume** = `{ offset: bytesReceived, ifUnchanged: { size: totalBytes, mtimeMs } }` from the
  first response; `changed` means start over. Covered end to end in `cli`'s
  `file-transfer-sdk-e2e.test.ts` (whole file, two consecutive ranges, abort + resume to a matching
  SHA-256, resume after modification).
- **`upload()` streams and paces.** Chunks are at most 32 KiB (`Begin`/`Chunk`/`End` opcodes and the
  chunk size are unchanged). A `Blob` is read one `slice()` at a time (never `arrayBuffer()` of the
  whole file); an async iterable is pulled one item at a time and oversized items are re-cut.
  Before each chunk it polls (10 ms timer) while `daemon.bufferedAmount` is above
  `UPLOAD_HIGH_WATER_BYTES` (1 MiB, exported; **chosen, not measured**), so the socket queue stays
  within the mark plus one frame. No `bufferedAmount` → never congested. `onProgress(sent, total?)`
  fires after every chunk (cumulative `sent`; `total` is the byte length for `Uint8Array`/`Blob`,
  `undefined` for an iterable; an empty source reports `(0, 0)`). `new FileTransferClient(daemon,
  { highWaterBytes?, sleep? })` overrides the mark and the timer (tests).
- **Completion depends on `server_info.features.fileTransferAck`.** With it, the request carries
  `ack: true` and `upload()` resolves on the matching `file_upload_complete` push (by `transferId`;
  the listener is registered before `Begin` goes out), rejecting with the daemon's `error` when
  `ok` is false — a failure push mid-transfer also stops sending. That wait has **no timeout** (it
  is not an RPC), so a long upload is never cut off by `rpcTimeoutMs`. Without the feature (older
  daemon) it resolves once the transport's buffered amount reaches 0 (or is unknown) after `End` —
  the bytes have left this machine, not necessarily reached the disk.
- **Cancel and failure leave nothing behind.** `signal` aborting sends an `Error` frame for the
  stream (only before `End`, and only if the daemon has not already reported the transfer done —
  stream ids get reused) and rejects with a `DOMException` named `AbortError`; an abort while the
  `file_upload_request` is still in flight returns the stream when it arrives. A source error does
  the same with a plain `Error`. A dropped connection (any non-`open` state change) or `stop()`
  rejects without sending. In every case the abort/state/session listeners are removed and
  `pendingUploads` returns to 0.
- **No `Promise.withResolvers` in `src/`.** The SDK runs in browsers/React Native older than ES2024
  and compiles with `lib: ES2023`; use `new Promise` here (tests may use `withResolvers`).

---

## Invariants

- **`RpcTimeoutError` must NOT close the socket.** It is an operation-level failure.
- **`clientId` must be stable** across reconnects (same session identity).
- **`hello` is re-sent on every `connect()` call**, including reconnects — `DaemonClient` always
  sends the same capabilities map so reconnect rehydrates them transparently.
- **`createRelayTransport` supports `sendBinary()`.** Terminal I/O and file-transfer chunks work
  over relay as channel binary records (one raw binary WebSocket frame each, no base64 — see
  `@av-pi-studio/relay`'s README § Wire protocol); `DaemonClient.onTerminalFrame`/
  `onFileTransferFrame` receive them identically regardless of transport.
- **`createRelayTransport` always generates a FRESH ephemeral keypair per channel** — never reuse
  one across connections; only the daemon's public key (from the pairing offer) is persistent. The
  rendezvous **session id** is a separate, non-secret routing label — deterministic by default
  (`deriveRelaySessionId(daemonPublicKey)`), unlike the keypair — so it staying the same across
  reconnects does NOT weaken "new session → new keys" (architecture/relay-e2ee.md § Error
  Handling): the shared key still comes from the fresh ephemeral keypair, never from the session id.
- **`randomId()`** (exported from `daemon-client.ts`) is the one portable id generator for both RPC
  `requestId`s and `FileTransferClient.upload()`'s `transferId` — `crypto.randomUUID` where
  available, else a `Date.now()`+`Math.random()` fallback. `crypto.randomUUID` requires a secure
  context and is NOT guaranteed present in every browser/webview the client runs in (regression
  hit in practice: an insecure-context web-client build threw `crypto.randomUUID is not a
function` on upload) — never call `crypto.randomUUID()` directly in this package; use
  `randomId()`.

---

## Testing

```bash
npx vitest run packages/client
npx vitest run packages/cli/src/agent-ui-sdk-e2e.test.ts   # cross-package Extension UI E2E (real daemon)
npx vitest run packages/cli/src/file-transfer-sdk-e2e.test.ts   # upload() + ranged download() against a real daemon (ack, bytes on disk, SHA-256, resume)
```

Tests inject stub `Transport` implementations and mock clocks; they do not open real sockets —
with two exceptions, both in `cli` because `client` and `server` have no dependency edge in either
direction. `packages/cli/src/agent-ui-sdk-e2e.test.ts` (sprint-067/task-004) drives a real
`PiStudioClient`/`AgentUiController` over a real WebSocket against a real dev daemon
(`@av-pi-studio/server`'s `startDevDaemon`), proving interoperability beyond this package's own
scripted-transport tests. `packages/cli/src/file-transfer-sdk-e2e.test.ts` (sprint-096/task-004) is
the second: `FileTransferClient` against the same dev daemon — `upload()` resolving on the daemon's
`file_upload_complete` with the bytes on disk matching, a daemon-side failure rejecting with the
daemon's error, and ranged `download()`/`downloadTo()` (whole file, two consecutive ranges, abort +
resume to a matching SHA-256, `changed` on resume after modification).
