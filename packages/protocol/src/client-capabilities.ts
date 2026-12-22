import { COMPAT, type CompatTag } from "./validation.js";

/**
 * Capability flags — the per-feature compatibility layer (MAIN-SCOPE §9,
 * architecture/websocket-protocol.md § Capability flags / Compatibility rules).
 *
 * Two directions:
 *  - `CLIENT_CAPS` (client → daemon, advertised in `hello.capabilities`): the daemon stores these
 *    per connection so the wire boundary can ask one question, `supports(caps, flag)`. New wire
 *    enum values are gated through this so an old client never receives a value it didn't advertise.
 *  - `SERVER_FEATURES` (daemon → client, in `server_info.features.*`): new *features* advertise a
 *    flag; clients either run the feature or show "update the host." No degraded fallback path.
 */

// ---------------------------------------------------------------------------
// CLIENT_CAPS (client → daemon, hello.capabilities)
// ---------------------------------------------------------------------------

export const CLIENT_CAPS = {
  /** Client renders custom per-mode icons. */
  custom_mode_icons: "custom_mode_icons",
  /** Client understands the merged reasoning stream enum value. */
  reasoning_merge_enum: "reasoning_merge_enum",
  /** Client can consume a reflowable terminal snapshot payload. */
  terminal_reflowable_snapshot: "terminal_reflowable_snapshot",
  /** Client renders markdown images (`![alt](path)`) whose target is a local filesystem path. */
  inline_image_markdown: "inline_image_markdown",
  /** Client renders markdown links (`[label](path)`) whose target is a local filesystem path as an open-file action. */
  file_link_markdown: "file_link_markdown",
  /** Client renders `language-mermaid` fenced code blocks as a live diagram (flowcharts, sequence diagrams, etc.). */
  mermaid_diagram_markdown: "mermaid_diagram_markdown",
  /** Client renders `language-svg` fenced code blocks as an inline image (custom figures Mermaid cannot draw). */
  svg_diagram_markdown: "svg_diagram_markdown",
} as const;

export type ClientCapabilityKey = keyof typeof CLIENT_CAPS;
export type ClientCapability = (typeof CLIENT_CAPS)[ClientCapabilityKey];

// ---------------------------------------------------------------------------
// SERVER_FEATURES (daemon → client, server_info.features.*)
// ---------------------------------------------------------------------------

export const SERVER_FEATURES = {
  providersSnapshot: "providersSnapshot",
  checkoutGithubSetAutoMerge: "checkoutGithubSetAutoMerge",
  daemonStatusRpc: "daemonStatusRpc",
  "terminal-restore-modes": "terminal-restore-modes",
  checkoutRefresh: "checkoutRefresh",
  extensionPacks: "extensionPacks",
  providerAuth: "providerAuth",
  extensionUi: "extensionUi",
  thinkingLevels: "thinkingLevels",
  viewerSettings: "viewerSettings",
  /**
   * `agent_fork_request` creates a new agent holding the forked session and answers with it
   * (`payload.agent`, `payload.text`, `payload.images`); the source agent is untouched.
   */
  forkNewSession: "forkNewSession",
  compactionEvents: "compactionEvents",
  skills: "skills",
  agentTodos: "agentTodos",
  daemonObservability: "daemonObservability",
  /**
   * `file_upload_request.ack` is honoured: the daemon answers an acknowledged upload with a
   * `file_upload_complete` push once the file is closed (or has failed).
   */
  fileTransferAck: "fileTransferAck",
  /**
   * `file_download_request` takes a `path` and an optional byte range, is answered before the
   * stream starts and carries the file's size; the download token is gone.
   */
  fileDownloadRanges: "fileDownloadRanges",
  /**
   * The `daemon_update_*` family and the `daemon_update_status` broadcast are spoken. Says nothing
   * about whether this install can update; `DaemonUpdateStatus.state` does.
   */
  daemonUpdate: "daemonUpdate",
  /**
   * `steer_retract_request` and `steer_force_request` are answered, and the
   * `user_message_retracted` stream event is emitted.
   */
  steeringControls: "steeringControls",
  /**
   * `file_copy_request` is answered (copy into a folder with VS Code naming) and
   * `file_move_request` honours `overwrite`.
   */
  fileCopy: "fileCopy",
  /**
   * `agent_shake_request` is answered (replace heavy old content with placeholders, no model call)
   * and a shake is shown as a `compaction` stream event with `method: "shake"`.
   */
  contextShake: "contextShake",
  /**
   * `context_settings_request` / `context_settings_set_request` are answered (daemon-wide automatic
   * compaction policy) and `context_settings_update` is broadcast after a change.
   */
  contextSettings: "contextSettings",
  /**
   * `skills_set_categories_request` is answered, and `skills_list_response` carries
   * `skillCategories` on packages with a valid catalog and `category` on their skills.
   */
  skillCategories: "skillCategories",
  /**
   * The `mcp_servers_*` request/response family, the `mcp_servers_changed` and
   * `mcp_servers_status_update` broadcasts, and `tool_call.parentCallId` are spoken.
   */
  mcpServers: "mcpServers",
} as const;

export type ServerFeatureKey = keyof typeof SERVER_FEATURES;
export type ServerFeature = (typeof SERVER_FEATURES)[ServerFeatureKey];

/**
 * COMPAT annotations for each server feature flag (version added + removal date). The removal dates
 * are placeholders to be confirmed against the live `ServerInfoStatusPayloadSchema`. Grep `COMPAT(`
 * to enumerate cleanup work.
 */
export const SERVER_FEATURE_COMPAT: Record<ServerFeatureKey, CompatTag> = {
  // COMPAT(providersSnapshot): added 0.0.0, remove by TBD
  providersSnapshot: COMPAT({ name: "providersSnapshot", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(checkoutGithubSetAutoMerge): added 0.0.0, remove by TBD
  checkoutGithubSetAutoMerge: COMPAT({
    name: "checkoutGithubSetAutoMerge",
    addedIn: "0.0.0",
    removeBy: "TBD",
  }),
  // COMPAT(daemonStatusRpc): added 0.0.0, remove by TBD
  daemonStatusRpc: COMPAT({ name: "daemonStatusRpc", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(terminal-restore-modes): added 0.0.0, remove by TBD
  "terminal-restore-modes": COMPAT({
    name: "terminal-restore-modes",
    addedIn: "0.0.0",
    removeBy: "TBD",
  }),
  // COMPAT(checkoutRefresh): added 0.0.0, remove by TBD
  checkoutRefresh: COMPAT({ name: "checkoutRefresh", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(extensionPacks): added 0.0.0, remove by TBD
  extensionPacks: COMPAT({ name: "extensionPacks", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(providerAuth): added 0.0.0, remove by TBD
  providerAuth: COMPAT({ name: "providerAuth", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(extensionUi): added 0.0.0, remove by TBD
  extensionUi: COMPAT({ name: "extensionUi", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(thinkingLevels): added 0.0.0, remove by TBD
  thinkingLevels: COMPAT({ name: "thinkingLevels", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(viewerSettings): added 0.0.0, remove by TBD
  viewerSettings: COMPAT({ name: "viewerSettings", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(forkNewSession): added 0.3.22, remove by TBD
  forkNewSession: COMPAT({ name: "forkNewSession", addedIn: "0.3.22", removeBy: "TBD" }),
  // COMPAT(compactionEvents): added 0.0.0, remove by TBD
  compactionEvents: COMPAT({ name: "compactionEvents", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(skills): added 0.0.0, remove by TBD
  skills: COMPAT({ name: "skills", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(agentTodos): added 0.0.0, remove by TBD
  agentTodos: COMPAT({ name: "agentTodos", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(daemonObservability): added 0.0.0, remove by TBD
  daemonObservability: COMPAT({ name: "daemonObservability", addedIn: "0.0.0", removeBy: "TBD" }),
  // COMPAT(fileTransferAck): added 0.0.118, remove by TBD
  fileTransferAck: COMPAT({ name: "fileTransferAck", addedIn: "0.0.118", removeBy: "TBD" }),
  // COMPAT(fileDownloadRanges): added 0.0.119, remove by TBD
  fileDownloadRanges: COMPAT({ name: "fileDownloadRanges", addedIn: "0.0.119", removeBy: "TBD" }),
  // COMPAT(daemonUpdate): added 0.0.130, remove by TBD
  daemonUpdate: COMPAT({ name: "daemonUpdate", addedIn: "0.0.130", removeBy: "TBD" }),
  // COMPAT(steeringControls): added 0.3.28, remove by TBD
  steeringControls: COMPAT({ name: "steeringControls", addedIn: "0.3.28", removeBy: "TBD" }),
  // COMPAT(fileCopy): added 0.3.28, remove by TBD
  fileCopy: COMPAT({ name: "fileCopy", addedIn: "0.3.28", removeBy: "TBD" }),
  // COMPAT(contextShake): added 0.3.32, remove by TBD
  contextShake: COMPAT({ name: "contextShake", addedIn: "0.3.32", removeBy: "TBD" }),
  // COMPAT(contextSettings): added 0.3.32, remove by TBD
  contextSettings: COMPAT({ name: "contextSettings", addedIn: "0.3.32", removeBy: "TBD" }),
  // COMPAT(skillCategories): added 0.3.33, remove by TBD
  skillCategories: COMPAT({ name: "skillCategories", addedIn: "0.3.33", removeBy: "TBD" }),
  // COMPAT(mcpServers): added 0.3.22, remove by TBD
  mcpServers: COMPAT({ name: "mcpServers", addedIn: "0.3.22", removeBy: "TBD" }),
};

// ---------------------------------------------------------------------------
// Gating helper (models daemon-side `session.supports(...)`)
// ---------------------------------------------------------------------------

/** The forms a stored capability set can take on the daemon session. */
export type CapabilitySet = Record<string, boolean> | readonly string[] | Set<string> | undefined;

/**
 * Returns true only if `flag` is advertised by `caps`. Used at serialization time to gate new wire
 * enum values: `if (session.supports(CLIENT_CAPS.reasoning_merge_enum)) emit(newValue) else emit(old)`.
 */
export function supports(caps: CapabilitySet, flag: string): boolean {
  if (!caps) return false;
  if (caps instanceof Set) return caps.has(flag);
  if (Array.isArray(caps)) return caps.includes(flag);
  return (caps as Record<string, boolean>)[flag] === true;
}
