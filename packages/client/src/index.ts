// @av-pi-studio/client — low-level daemon WS driver + Pi-StudioClient SDK facade.
import { PROTOCOL_PACKAGE } from "@av-pi-studio/protocol";

export const CLIENT_PACKAGE = "@av-pi-studio/client" as const;

/** Proves the client consumes protocol's emitted declarations. */
export const PROTOCOL_DEP = PROTOCOL_PACKAGE;

// Transport abstraction (direct WS; relay rides the same API).
export * from "./transport.js";

// Client-side relay E2EE transport (same Transport API as direct WS).
export * from "./relay-transport.js";

// Pairing-URL fragment parsing (relay offer key).
export * from "./pairing.js";

// Low-level daemon WebSocket driver.
export * from "./daemon-client.js";

// High-level PiStudioClient SDK facade + handles.
export * from "./pistudio-client.js";

// One daemon subscription per agent behind `timeline.subscribe` (snapshots, resubscription).
export * from "./agent-stream.js";

// Waiting for an agent's turn to end (pure settle decisions + the wait itself).
export * from "./agent-wait.js";

// Extension-UI pure state module (reducer/selectors, sprint-067).
export * from "./agent-ui-state.js";

// Agent Todos pure state module (reducer/selectors, sprint-079).
export * from "./agent-todos-state.js";

// Extension-UI controller (subscribe-then-list, reconnect resync, agent pruning, sprint-067).
export * from "./agent-ui-controller.js";

// Terminal-stream router (binary frame demux per slot).
export * from "./terminal-stream-router.js";

// File-transfer client (binary download frame demux + assembly).
export * from "./file-transfer-client.js";

// Reconnection + capability-rehydrate driver.
export * from "./reconnect.js";

// MCP servers (sprint-201): the facade's request/options types (also reachable through the
// `pistudio-client.js` star export) and the wire/domain types its methods return, so consumers
// import the whole MCP surface from `@av-pi-studio/client`'s root.
export type {
  SaveMcpServerRequest,
  PatchMcpServerRequest,
  RemoveMcpServerRequest,
  ImportMcpServersRequest,
  SetMcpServerOptionsRequest,
  GetMcpServerStatusOptions,
} from "./pistudio-client.js";
export type {
  McpServerView,
  SecretView,
  McpStatusSnapshot,
  McpStatusServer,
  McpStatusTool,
  McpServersErrorCode,
  McpKeepSecrets,
  McpServersListResponse,
  McpServersSaveResponse,
  McpServersPatchResponse,
  McpServersRemoveResponse,
  McpServersImportResponse,
  McpServersSetOptionsResponse,
  McpServersSignOutResponse,
  McpServersStatusResponse,
} from "@av-pi-studio/protocol";
