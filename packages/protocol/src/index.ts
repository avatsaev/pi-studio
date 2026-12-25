// @av-pi-studio/protocol — shared wire schemas, codecs, capability flags.
// Depends on no other workspace package (see MAIN-SCOPE.md §3).

/** Protocol package version marker; real wire schemas land in sprint-002. */
export const PROTOCOL_PACKAGE = "@av-pi-studio/protocol" as const;

// Shared validation conventions + base primitive schemas (reused by protocol + persistence).
export * from "./validation.js";

// WebSocket wire schemas: top-level envelopes, handshake, session messages.
export * from "./messages.js";

// Capability flags + serialization-time gating.
export * from "./client-capabilities.js";

// Binary frame codecs (terminal stream + file transfer).
export * from "./binary-frames/index.js";

// ANSI escape-sequence removal, shared by the daemon and clients.
export * from "./ansi.js";

// Endpoint/host parsing.
export * from "./endpoint.js";

// Provider manifest types.
export * from "./provider-manifest.js";

// Pure skill-install-source classifier (sprint-077/task-002), shared client/daemon.
export * from "./source-detect.js";

// Pure Pi package install-source parser (Settings → Extensions), shared client/daemon.
export * from "./pi-package-source.js";

// `details.figure` of a completed `show_figure` tool call, shared by the daemon's built-in extension and the workbench.
export * from "./figure-details.js";

// Zod mirror of Pi's `mcp.json` server entries, shared by the daemon and the workbench.
export * from "./mcp-servers.js";
