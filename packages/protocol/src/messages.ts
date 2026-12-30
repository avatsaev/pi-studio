import { z } from "zod";

import {
  mcpEntryExposureSchema,
  mcpExposureSchema,
  mcpServerEntrySchema,
  mcpServerNameSchema,
} from "./mcp-servers.js";
import { isoTimestampSchema } from "./validation.js";

/**
 * WebSocket wire schemas (architecture/websocket-protocol.md).
 *
 * The protocol mixes JSON text frames (these schemas) with a small binary framing for
 * terminal/file streams (see `binary-frames/`). All schemas are append-only: new fields are
 * optional with defaults, types are never narrowed, fields are never removed.
 *
 * Built up across sprint-002:
 *  - task-001: top-level envelopes + handshake.
 *  - task-003: the session message family union (agent / timeline / permission core).
 */

// ===========================================================================
// Shared wire primitives
// ===========================================================================

/**
 * A wire timestamp. Accepts either an epoch-millis number or an ISO-8601 string so the type is
 * never narrowed across versions (append-only rule).
 */
export const wireTimestampSchema = z.union([z.number(), isoTimestampSchema]);
export type WireTimestamp = z.infer<typeof wireTimestampSchema>;

// ===========================================================================
// Handshake
// ===========================================================================

/**
 * Client kinds that may connect. The enum is CLOSED on purpose: a daemon up to 0.0.117 fails `hello`
 * validation on an unknown value, so a new kind of client must
 * connect as one of these and say what it is through `hello.platform`. The desktop app connects as
 * `browser` with `platform: "desktop"`.
 */
export const clientTypeSchema = z.enum(["mobile", "browser", "cli", "mcp"]);
export type ClientType = z.infer<typeof clientTypeSchema>;

/** Longest `hello.platform` the daemon keeps; anything longer is dropped, not rejected. */
export const PLATFORM_MAX_LENGTH = 32;

/**
 * Client → Server handshake. Must be the first frame on a connection. `capabilities` advertises
 * the `CLIENT_CAPS.*` flags the client supports (a string→boolean map; see client-capabilities.ts).
 */
export const helloSchema = z.object({
  type: z.literal("hello"),
  clientId: z.string(),
  clientType: clientTypeSchema,
  protocolVersion: z.number(),
  /**
   * Free-form, lowercase platform label (`"desktop"`). Informational: nothing branches on it. An
   * over-long or non-string value is DROPPED (the handshake still succeeds), and daemons that
   * predate the field ignore it, so it is safe to send to any daemon.
   */
  platform: z.string().max(PLATFORM_MAX_LENGTH).optional().catch(undefined),
  appVersion: z.string().optional(),
  capabilities: z.record(z.string(), z.boolean()).optional(),
});
export type Hello = z.infer<typeof helloSchema>;

/**
 * The `server_info` payload carried by the `status` envelope. There is no dedicated welcome
 * message — the server emits this after accepting the hello, then begins streaming.
 *
 * `homeDir` is the daemon host's home directory (`os.homedir()`), the authoritative value clients
 * expand a `~`-prefixed `cwd`/path against. It is the daemon's home, not the client's: a browser on
 * macOS may drive a Linux daemon (or vice versa), so a client MUST never derive it locally.
 * Optional only for wire compatibility with daemons predating it — a client that gets no value
 * leaves tilde paths unexpanded rather than guessing.
 */
export const serverInfoPayloadSchema = z.object({
  status: z.literal("server_info"),
  serverId: z.string(),
  hostname: z.string().optional(),
  version: z.string().optional(),
  homeDir: z.string().optional(),
  capabilities: z.record(z.string(), z.unknown()),
  features: z.record(z.string(), z.unknown()),
});
export type ServerInfoPayload = z.infer<typeof serverInfoPayloadSchema>;

/** Server → Client status envelope wrapping `server_info`. */
export const statusSchema = z.object({
  type: z.literal("status"),
  payload: serverInfoPayloadSchema,
});
export type Status = z.infer<typeof statusSchema>;

// ===========================================================================
// Liveness (JSON ping/pong, NOT RFC6455 ping — browsers/RN cannot access protocol ping)
// ===========================================================================

export const pingSchema = z.object({
  type: z.literal("ping"),
  requestId: z.string(),
  clientSentAt: wireTimestampSchema.optional(),
});
export type Ping = z.infer<typeof pingSchema>;

export const pongSchema = z.object({
  type: z.literal("pong"),
  requestId: z.string(),
  clientSentAt: wireTimestampSchema.optional(),
  serverReceivedAt: wireTimestampSchema,
  serverSentAt: wireTimestampSchema,
});
export type Pong = z.infer<typeof pongSchema>;

// ===========================================================================
// RPC naming convention
// ===========================================================================

export type RpcDirection = "request" | "response";

/**
 * Builds a dotted RPC name: `domain.provider.operation.direction`
 * (e.g. `checkout.github.set_auto_merge.request`). Segments read left→right:
 * domain → provider/subsystem → operation (a verb) → direction. New RPCs use this form; legacy
 * flat names (e.g. `checkout_pr_merge_request`) remain *accepted* but must not be generated.
 */
export function rpcName(
  domain: string,
  providerOrSubsystem: string,
  operation: string,
  direction: RpcDirection,
): string {
  return `${domain}.${providerOrSubsystem}.${operation}.${direction}`;
}

// ===========================================================================
// Agent session config (create_agent_request)
// ===========================================================================

/** Status the daemon reports for an agent (architecture/persistence.md — `lastStatus`). */
export const agentStatusEnum = z.enum(["initializing", "idle", "running", "error", "closed"]);
export type AgentStatus = z.infer<typeof agentStatusEnum>;

export const imageAttachmentSchema = z
  .object({ mimeType: z.string().optional(), data: z.string().optional() })
  .passthrough();
export type ImageAttachment = z.infer<typeof imageAttachmentSchema>;

export const agentAttachmentsSchema = z
  .object({
    prs: z.array(z.unknown()).optional(),
    issues: z.array(z.unknown()).optional(),
  })
  .passthrough();

/**
 * `AgentSessionConfig` — provider/model and run options for an agent. `provider`/
 * `model`/`thinkingOptionId` are dynamic strings (discovered at runtime per agent-providers.md),
 * not fixed enums, so they are not narrowed here.
 */
export const agentSessionConfigSchema = z.object({
  provider: z.string(),
  cwd: z.string(),
  model: z.string().optional(),
  /** The model's own underlying LLM provider (e.g. `"anthropic"`), pinned alongside `model` when
   * a deferred draft materializes (either the resolved default or an explicit `/model` pick) —
   * required to replay it via `setProviderModel` on first spawn, since neither `createSession`
   * nor `resumeSession` consult this field (Pi resolves its own default at spawn). */
  modelProvider: z.string().optional(),
  thinkingOptionId: z.string().optional(),
  featureValues: z.record(z.string(), z.unknown()).optional(),
  title: z.string().nullable().optional(),
  approvalPolicy: z.string().optional(),
  sandboxMode: z.string().optional(),
  networkAccess: z.boolean().optional(),
  webSearch: z.boolean().optional(),
  extra: z.object({ pi: z.unknown().optional() }).passthrough().optional(),
  systemPrompt: z.string().optional(),
});
export type AgentSessionConfig = z.infer<typeof agentSessionConfigSchema>;

export const createAgentRequestSchema = z.object({
  type: z.literal("create_agent_request"),
  requestId: z.string(),
  config: agentSessionConfigSchema,
  env: z.record(z.string(), z.string()).optional(),
  workspaceId: z.string().optional(),
  worktreeName: z.string().optional(),
  initialPrompt: z.string().optional(),
  clientMessageId: z.string().optional(),
  outputSchema: z.record(z.string(), z.unknown()).optional(),
  images: z.array(imageAttachmentSchema).optional(),
  attachments: agentAttachmentsSchema.optional(),
  git: z.unknown().optional(),
  worktree: z.unknown().optional(),
  autoArchive: z.boolean().optional(),
  labels: z.record(z.string(), z.string()).default({}),
});
export type CreateAgentRequest = z.infer<typeof createAgentRequestSchema>;

/** Answer to `create_agent_request`: the agent was accepted; the turn's outcome arrives as stream rows and one `agent_update`. */
export const createAgentResponseSchema = z.object({
  type: z.literal("create_agent_response"),
  requestId: z.string(),
  payload: z.object({ agentId: z.string() }).passthrough(),
});
export type CreateAgentResponse = z.infer<typeof createAgentResponseSchema>;

// Contract for create and send answers: a `create_agent_response` or
// `agent_prompt_response` means the request was ACCEPTED, not that the turn
// finished. The outcome arrives as `agent_stream` rows and one `agent_update`.

export const sendAgentPromptRequestSchema = z
  .object({
    type: z.literal("send_agent_prompt"),
    requestId: z.string(),
    agentId: z.string(),
    prompt: z.string(),
    clientMessageId: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
  })
  .passthrough();
export type SendAgentPromptRequest = z.infer<typeof sendAgentPromptRequestSchema>;

/** Answer to `send_agent_prompt`: the prompt was accepted; the turn's outcome arrives as stream rows and one `agent_update`. */
export const agentPromptResponseSchema = z
  .object({
    type: z.literal("agent_prompt_response"),
    requestId: z.string(),
    payload: z.object({ agentId: z.string() }).passthrough(),
  })
  .passthrough();
export type AgentPromptResponse = z.infer<typeof agentPromptResponseSchema>;

// ===========================================================================
// Agent lifecycle messages
// ===========================================================================

export const agentUpdateSchema = z.object({
  type: z.literal("agent_update"),
  agentId: z.string(),
  status: agentStatusEnum.optional(),
  title: z.string().nullable().optional(),
  labels: z.record(z.string(), z.string()).optional(),
});

export const agentStatusMessageSchema = z.object({
  type: z.literal("agent_status"),
  agentId: z.string(),
  status: agentStatusEnum,
});

/** One agent entry as listed by `agent_list` (and carried by `agent_fork_response.payload.agent`). */
export const agentListEntrySchema = z.object({ agentId: z.string() }).passthrough();
export type AgentListEntry = z.infer<typeof agentListEntrySchema>;

export const agentListSchema = z.object({
  type: z.literal("agent_list"),
  agents: z.array(agentListEntrySchema),
});

export const agentDeletedSchema = z.object({
  type: z.literal("agent_deleted"),
  agentId: z.string(),
});

export const agentArchivedSchema = z.object({
  type: z.literal("agent_archived"),
  agentId: z.string(),
  archivedAt: isoTimestampSchema.optional(),
});

// ===========================================================================
// Tool-call details + stream events
// ===========================================================================

/** Where the daemon trimmed a tool call's arguments: a JSON Pointer (RFC 6901) and what was left out. */
export const argumentsCutSchema = z.object({
  path: z.string(),
  omittedBytes: z.number().int().nonnegative().optional(),
  omittedItems: z.number().int().nonnegative().optional(),
  omittedFields: z.number().int().nonnegative().optional(),
});
export type ArgumentsCut = z.infer<typeof argumentsCutSchema>;

/** `ToolCallDetail` — normalized across providers, discriminated on `kind`. */
export const toolCallDetailSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("shell"),
    command: z.string().optional(),
    output: z.string().optional(),
  }),
  z.object({ kind: z.literal("read"), path: z.string().optional(), output: z.string().optional() }),
  z.object({
    kind: z.literal("edit"),
    path: z.string().optional(),
    diff: z.string().optional(),
    output: z.string().optional(),
  }),
  z.object({
    kind: z.literal("write"),
    path: z.string().optional(),
    output: z.string().optional(),
  }),
  z.object({
    kind: z.literal("search"),
    query: z.string().optional(),
    output: z.string().optional(),
  }),
  z.object({
    kind: z.literal("tool"),
    /** The tool's own name, verbatim (an extension tool, or any name that is not a Pi built-in). */
    name: z.string(),
    /** The call's arguments as a JSON value, trimmed to stay valid and at most 64 KiB (see `argumentsCut`). */
    arguments: z.unknown().optional(),
    argumentsCut: z.array(argumentsCutSchema).optional(),
    output: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
    imagesOmitted: z.number().int().nonnegative().optional(),
    /** The finished call's result `details` as a JSON value, trimmed like `arguments` (see `detailsCut`). Never on a start or partial event. */
    details: z.unknown().optional(),
    detailsCut: z.array(argumentsCutSchema).optional(),
  }),
]);
export type ToolCallDetail = z.infer<typeof toolCallDetailSchema>;

/** `AgentStreamEvent` — discriminated on `kind`. */
export const agentStreamEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("user_message"),
    messageId: z.string().optional(),
    text: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
  }),
  z.object({
    kind: z.literal("custom_message"),
    /** The extension's own message type, verbatim. */
    customType: z.string(),
    /** Markdown text, ANSI escape sequences removed. */
    text: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
    /** The message's `details` as a JSON value, trimmed like a tool result's (see `detailsCut`). */
    details: z.unknown().optional(),
    detailsCut: z.array(argumentsCutSchema).optional(),
  }),
  z.object({
    kind: z.literal("assistant_message"),
    messageId: z.string().optional(),
    text: z.string().optional(),
    /**
     * Set on the marker event that closes an assistant text block (Pi's `text_end` delta). The
     * text is complete and will not grow, so a renderer can switch from its cheap streaming tier
     * to full markdown immediately instead of waiting for `turn_completed`, which is one
     * `agent_end` — potentially minutes of tool execution — away. Carries no `text` of its own
     * when emitted as a standalone marker; hydrated history sets it alongside the block's full
     * text. Older clients see an empty `assistant_message` and no-op.
     */
    final: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("reasoning"),
    text: z.string().optional(),
    /** Closes a thinking block (Pi's `thinking_end` delta) — see `assistant_message.final`. */
    final: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal("tool_call"),
    callId: z.string().optional(),
    /**
     * The `callId` of the tool call that made this call (e.g. a codemode script calling an MCP tool);
     * absent for model-issued calls. Clients that do not know it render the call flat, as before.
     */
    parentCallId: z.string().optional(),
    tool: toolCallDetailSchema,
    status: z.string().optional(),
    /**
     * Ephemeral in-flight output snapshot (Pi `tool_execution_update`). Producer contract: broadcast
     * with no `seq`, never appended to the timeline, never replayed from history, and never sent
     * after the call's terminal event. Consumer contract: upsert by `callId` and let the snapshot
     * supersede earlier output — never accumulate. Describes the delivery, not the tool call, so a
     * client must not store it on its row model.
     */
    partial: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("turn_started"), turnId: z.string().optional() }),
  z.object({ kind: z.literal("turn_completed"), turnId: z.string().optional() }),
  z.object({
    kind: z.literal("turn_failed"),
    turnId: z.string().optional(),
    error: z.string().optional(),
  }),
  z.object({ kind: z.literal("turn_canceled"), turnId: z.string().optional() }),
  z.object({ kind: z.literal("error"), message: z.string().optional() }),
  z.object({
    kind: z.literal("queue_update"),
    steering: z.array(z.string()).optional(),
    followUp: z.array(z.string()).optional(),
    /**
     * Parallel to `steering` / `followUp`: the `messageId` Pi Studio queued each entry under,
     * `null` for strings the daemon's queue copy does not own.
     */
    steeringIds: z.array(z.string().nullable()).optional(),
    followUpIds: z.array(z.string().nullable()).optional(),
  }),
  /**
   * A queued message was taken back (steer_retract_request) before the agent read it: the row
   * with this `messageId` leaves the timeline. Stored; old clients ignore the unknown kind.
   */
  z.object({
    kind: z.literal("user_message_retracted"),
    messageId: z.string(),
  }),
  /**
   * One context compaction (manual or Pi's automatic threshold/overflow), upserted by
   * `compactionId`: a `started` event opens it and exactly one terminal phase (`completed`,
   * `failed`, `canceled`) closes it. `reason` and `willRetry` ride `started`/terminal events;
   * `tokensBefore`, `estimatedTokensAfter` and `summary` appear on `completed` only; `error` on
   * `failed` only. Rows rebuilt from Pi's session file (hydration) are a lone `completed` carrying
   * `tokensBefore` + `summary` — Pi persists neither `reason` nor `estimatedTokensAfter`.
   * Deliberately NOT `kind: "error"`: a failed compaction must not flip an agent to `error`.
   *
   * A context shake (heavy old content replaced by placeholders, no model call) rides the same
   * event with `method: "shake"` and `regions` (how many regions were replaced); it carries no
   * `summary`. `method` is absent on rows from before shake existed, which are summaries; a client
   * that does not know the field shows a shake as an ordinary compaction divider.
   */
  z.object({
    kind: z.literal("compaction"),
    compactionId: z.string(),
    phase: z.enum(["started", "completed", "failed", "canceled"]),
    reason: z.enum(["manual", "threshold", "overflow"]).optional(),
    method: z.enum(["shake", "summary"]).optional(),
    regions: z.number().optional(),
    tokensBefore: z.number().optional(),
    estimatedTokensAfter: z.number().optional(),
    summary: z.string().optional(),
    error: z.string().optional(),
    willRetry: z.boolean().optional(),
  }),
]);
export type AgentStreamEvent = z.infer<typeof agentStreamEventSchema>;

export const agentStreamSchema = z.object({
  type: z.literal("agent_stream"),
  agentId: z.string(),
  seq: z.number().optional(),
  timestamp: wireTimestampSchema.optional(),
  event: agentStreamEventSchema,
});

// ===========================================================================
// Timeline fetch (authoritative paged history)
// ===========================================================================

export const timelineDirectionEnum = z.enum(["before", "after"]);
export type TimelineDirection = z.infer<typeof timelineDirectionEnum>;

export const sourceSeqRangeSchema = z.object({ start: z.number(), end: z.number() });
export type SourceSeqRange = z.infer<typeof sourceSeqRangeSchema>;

export const fetchAgentTimelineRequestSchema = z.object({
  type: z.literal("fetch_agent_timeline_request"),
  requestId: z.string(),
  agentId: z.string(),
  cursor: z.string().nullable().optional(),
  direction: timelineDirectionEnum,
  limit: z.number().optional(),
});
export type FetchAgentTimelineRequest = z.infer<typeof fetchAgentTimelineRequestSchema>;

export const fetchAgentTimelineResponseSchema = z.object({
  type: z.literal("fetch_agent_timeline_response"),
  requestId: z.string(),
  agentId: z.string().optional(),
  /** The timeline's id; sequence numbers are comparable only within one id. `""` when the agent has no timeline. */
  timelineId: z.string(),
  items: z.array(z.unknown()),
  seqStart: z.number(),
  seqEnd: z.number(),
  sourceSeqRanges: z.array(sourceSeqRangeSchema),
  collapsed: z.boolean(),
  hasNewer: z.boolean(),
  /** Whether the timeline holds a row before this page's first one. */
  hasOlder: z.boolean(),
  startCursor: z.string().nullable().optional(),
  endCursor: z.string().nullable().optional(),
});
export type FetchAgentTimelineResponse = z.infer<typeof fetchAgentTimelineResponseSchema>;

// ===========================================================================
// Agent stream subscriptions: a session receives `agent_stream` frames only for the agents it
// subscribed to. Subscribing answers with the newest page (or `unchanged`) and registers the
// session in one step, so the page plus the frames after it hold every row exactly once.
// ===========================================================================

/** Most `agent_stream` subscriptions one session may hold. */
export const AGENT_STREAM_SUBSCRIPTIONS_MAX = 64;
/** Largest `limit` of a subscribe request (rows in the answered page). */
export const AGENT_STREAM_SUBSCRIBE_LIMIT_MAX = 500;

export const agentStreamSubscribeRequestSchema = z
  .object({
    type: z.literal("agent_stream_subscribe_request"),
    requestId: z.string().optional(),
    agentId: z.string(),
    /** Newest rows wanted in the answered page; `0` (the default) answers with no row. */
    limit: z.number().int().min(0).max(AGENT_STREAM_SUBSCRIBE_LIMIT_MAX).optional(),
    /** What the caller already holds; matching the timeline's id and last sequence number answers `unchanged`. */
    known: z.object({ timelineId: z.string(), seqEnd: z.number().nullable() }).optional(),
  })
  .passthrough();
export type AgentStreamSubscribeRequest = z.infer<typeof agentStreamSubscribeRequestSchema>;

export const agentStreamSubscribeRefusalSchema = z.enum(["not_found", "too_many_subscriptions"]);
export type AgentStreamSubscribeRefusal = z.infer<typeof agentStreamSubscribeRefusalSchema>;

/** The three answers share one `type`, so they are a union, not separate session union members. */
export const agentStreamSubscribeResponseSchema = z.union([
  z
    .object({
      type: z.literal("agent_stream_subscribe_response"),
      requestId: z.string().optional(),
      ok: z.literal(true),
      agentId: z.string(),
      timelineId: z.string(),
      /** The newest `limit` projected items, oldest first. */
      items: z.array(z.unknown()),
      seqStart: z.number(),
      /** The timeline's last sequence number; `null` when it has no row. */
      seqEnd: z.number().nullable(),
      hasOlder: z.boolean(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal("agent_stream_subscribe_response"),
      requestId: z.string().optional(),
      ok: z.literal(true),
      agentId: z.string(),
      timelineId: z.string(),
      seqEnd: z.number().nullable(),
      unchanged: z.literal(true),
    })
    .passthrough(),
  z
    .object({
      type: z.literal("agent_stream_subscribe_response"),
      requestId: z.string().optional(),
      ok: z.literal(false),
      error: agentStreamSubscribeRefusalSchema,
    })
    .passthrough(),
]);
export type AgentStreamSubscribeResponse = z.infer<typeof agentStreamSubscribeResponseSchema>;

export const agentStreamUnsubscribeRequestSchema = z
  .object({
    type: z.literal("agent_stream_unsubscribe_request"),
    requestId: z.string().optional(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentStreamUnsubscribeRequest = z.infer<typeof agentStreamUnsubscribeRequestSchema>;

export const agentStreamUnsubscribeResponseSchema = z
  .object({
    type: z.literal("agent_stream_unsubscribe_response"),
    requestId: z.string().optional(),
    ok: z.literal(true),
  })
  .passthrough();
export type AgentStreamUnsubscribeResponse = z.infer<typeof agentStreamUnsubscribeResponseSchema>;

// ===========================================================================
// Tool-call permissions — RETIRED (sprint-086): schemas kept (append-only), never read or
// registered by the daemon; every type here answers `rpc_error unknown_message_type`.
// ===========================================================================

export const agentPermissionRequestSchema = z.object({
  type: z.literal("agent_permission_request"),
  requestId: z.string(),
  agentId: z.string(),
  toolName: z.string().optional(),
  tool: toolCallDetailSchema.optional(),
  action: z.unknown().optional(),
  responses: z.array(z.string()).optional(),
});

export const agentPermissionResolvedSchema = z.object({
  type: z.literal("agent_permission_resolved"),
  requestId: z.string(),
  agentId: z.string(),
  decision: z.string().optional(),
});

/** respond-to-permission RPC (client → daemon), dotted name `agent.permission.respond.request`. */
export const respondToPermissionRequestSchema = z.object({
  type: z.literal("agent.permission.respond.request"),
  requestId: z.string(),
  permissionRequestId: z.string(),
  response: z.unknown(),
});

export const respondToPermissionResponseSchema = z.object({
  type: z.literal("agent.permission.respond.response"),
  requestId: z.string(),
  payload: z.object({ resolved: z.boolean() }).passthrough(),
});

// ===========================================================================
// ===========================================================================
// Rewind RPC (features/rewind.md) — additive, new in sprint-015
// ===========================================================================

export const rewindModeSchema = z.enum(["conversation", "files", "both"]);
export type RewindMode = z.infer<typeof rewindModeSchema>;

export const agentRewindRequestSchema = z
  .object({
    type: z.literal("agent.rewind.request"),
    requestId: z.string(),
    agentId: z.string(),
    messageId: z.string(),
    mode: rewindModeSchema,
  })
  .passthrough();
export type AgentRewindRequest = z.infer<typeof agentRewindRequestSchema>;

export const agentRewindResponseSchema = z
  .object({
    type: z.literal("agent.rewind.response"),
    requestId: z.string(),
    payload: z
      .object({
        agentId: z.string(),
        messageId: z.string(),
        mode: rewindModeSchema,
        truncatedAt: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentRewindResponse = z.infer<typeof agentRewindResponseSchema>;

// ===========================================================================
// Slash-command operations (sprint-037): Pi built-ins with an RPC equivalent —
// /session, /compact, /new, /resume, /fork, /clone, /name, /export, /model, /copy.
// Pi's own RPC docs are explicit that built-in TUI commands without one of these RPC
// equivalents (e.g. /settings, /hotkeys) are never expanded by the `prompt` command and are
// intentionally NOT represented on the wire.
// ===========================================================================

export const agentTokenUsageSchema = z
  .object({
    input: z.number().optional(),
    output: z.number().optional(),
    cacheRead: z.number().optional(),
    cacheWrite: z.number().optional(),
    total: z.number().optional(),
  })
  .passthrough();
export type AgentTokenUsage = z.infer<typeof agentTokenUsageSchema>;

export const agentContextUsageSchema = z
  .object({
    tokens: z.number().nullable().optional(),
    contextWindow: z.number().optional(),
    percent: z.number().nullable().optional(),
  })
  .passthrough();
export type AgentContextUsage = z.infer<typeof agentContextUsageSchema>;

/** `/session` — mirrors Pi RPC `get_session_stats`. */
export const agentSessionStatsRequestSchema = z
  .object({
    type: z.literal("agent_session_stats_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentSessionStatsRequest = z.infer<typeof agentSessionStatsRequestSchema>;

export const agentSessionStatsResponseSchema = z
  .object({
    type: z.literal("agent_session_stats_response"),
    requestId: z.string(),
    payload: z
      .object({
        sessionId: z.string().optional(),
        sessionFile: z.string().optional(),
        userMessages: z.number().optional(),
        assistantMessages: z.number().optional(),
        toolCalls: z.number().optional(),
        toolResults: z.number().optional(),
        totalMessages: z.number().optional(),
        tokens: agentTokenUsageSchema.optional(),
        cost: z.number().optional(),
        contextUsage: agentContextUsageSchema.optional(),
        /** Current model id (sprint-042: poll-authoritative source for the workbench status
         * bar's model segment; back-filled server-side when the provider's own stats omit it). */
        model: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentSessionStatsResponse = z.infer<typeof agentSessionStatsResponseSchema>;

/** `/compact` — mirrors Pi RPC `compact`. */
export const agentCompactRequestSchema = z
  .object({
    type: z.literal("agent_compact_request"),
    requestId: z.string(),
    agentId: z.string(),
    customInstructions: z.string().optional(),
  })
  .passthrough();
export type AgentCompactRequest = z.infer<typeof agentCompactRequestSchema>;

export const agentCompactResponseSchema = z
  .object({
    type: z.literal("agent_compact_response"),
    requestId: z.string(),
    payload: z
      .object({
        summary: z.string().optional(),
        firstKeptEntryId: z.string().optional(),
        tokensBefore: z.number().optional(),
        /** Pi's estimate of the context size after compaction (not persisted by Pi). */
        estimatedTokensAfter: z.number().optional(),
        details: z.unknown().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentCompactResponse = z.infer<typeof agentCompactResponseSchema>;

/**
 * Context shake — replace heavy old content (large tool results, large fenced blocks) with short
 * placeholders that name a saved copy of the original; no model call. Refused with `rpc_error`
 * (`not_found`, `busy` while running or compacting, `unsupported`, `not_shakeable`, `cap_exceeded`).
 * An optional `mode` is reserved for later presets and rides `.passthrough()`.
 */
export const agentShakeRequestSchema = z
  .object({
    type: z.literal("agent_shake_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentShakeRequest = z.infer<typeof agentShakeRequestSchema>;

export const agentShakeOutcomeSchema = z.enum(["shaken", "nothing_to_shake"]);
export type AgentShakeOutcome = z.infer<typeof agentShakeOutcomeSchema>;

export const agentShakeResponseSchema = z
  .object({
    type: z.literal("agent_shake_response"),
    requestId: z.string(),
    payload: z
      .object({
        /** `nothing_to_shake`: nothing eligible, so nothing was written and `shakeId` is absent. */
        outcome: agentShakeOutcomeSchema,
        /** Names the saved-copy file (`shake/<agentId>/<shakeId>.log`); only on `shaken`. */
        shakeId: z.string().optional(),
        tokensBefore: z.number(),
        /** Estimate of the context size after the shake; only on `shaken`. */
        estimatedTokensAfter: z.number().optional(),
        /** Regions replaced; only on `shaken`. */
        regions: z.number().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentShakeResponse = z.infer<typeof agentShakeResponseSchema>;

/** `/new` — mirrors Pi RPC `new_session`. */
export const agentNewSessionRequestSchema = z
  .object({
    type: z.literal("agent_new_session_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentNewSessionRequest = z.infer<typeof agentNewSessionRequestSchema>;

export const agentNewSessionResponseSchema = z
  .object({
    type: z.literal("agent_new_session_response"),
    requestId: z.string(),
    payload: z.object({ cancelled: z.boolean() }).passthrough(),
  })
  .passthrough();
export type AgentNewSessionResponse = z.infer<typeof agentNewSessionResponseSchema>;

/** `/resume` — mirrors Pi RPC `switch_session`. */
export const agentSwitchSessionRequestSchema = z
  .object({
    type: z.literal("agent_switch_session_request"),
    requestId: z.string(),
    agentId: z.string(),
    sessionPath: z.string(),
  })
  .passthrough();
export type AgentSwitchSessionRequest = z.infer<typeof agentSwitchSessionRequestSchema>;

export const agentSwitchSessionResponseSchema = z
  .object({
    type: z.literal("agent_switch_session_response"),
    requestId: z.string(),
    payload: z.object({ cancelled: z.boolean() }).passthrough(),
  })
  .passthrough();
export type AgentSwitchSessionResponse = z.infer<typeof agentSwitchSessionResponseSchema>;

/** `/fork` — mirrors Pi RPC `fork`. */
export const agentForkRequestSchema = z
  .object({
    type: z.literal("agent_fork_request"),
    requestId: z.string(),
    agentId: z.string(),
    entryId: z.string(),
  })
  .passthrough();
export type AgentForkRequest = z.infer<typeof agentForkRequestSchema>;

export const agentForkResponseSchema = z
  .object({
    type: z.literal("agent_fork_response"),
    requestId: z.string(),
    payload: z
      .object({
        text: z.string(),
        /** The new agent holding the forked session (the source agent is untouched). */
        agent: agentListEntrySchema,
        /** Images of the forked-from message, to restore into the composer. */
        images: z.array(z.object({ mimeType: z.string(), data: z.string() })).optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentForkResponse = z.infer<typeof agentForkResponseSchema>;

/** Fork picker — mirrors Pi RPC `get_fork_messages`. */
export const agentForkMessagesRequestSchema = z
  .object({
    type: z.literal("agent_fork_messages_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentForkMessagesRequest = z.infer<typeof agentForkMessagesRequestSchema>;

export const agentForkMessagesResponseSchema = z
  .object({
    type: z.literal("agent_fork_messages_response"),
    requestId: z.string(),
    payload: z
      .object({
        messages: z.array(z.object({ entryId: z.string(), text: z.string() }).passthrough()),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentForkMessagesResponse = z.infer<typeof agentForkMessagesResponseSchema>;

/** `/clone` — mirrors Pi RPC `clone`. */
export const agentCloneRequestSchema = z
  .object({
    type: z.literal("agent_clone_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentCloneRequest = z.infer<typeof agentCloneRequestSchema>;

export const agentCloneResponseSchema = z
  .object({
    type: z.literal("agent_clone_response"),
    requestId: z.string(),
    payload: z.object({ cancelled: z.boolean() }).passthrough(),
  })
  .passthrough();
export type AgentCloneResponse = z.infer<typeof agentCloneResponseSchema>;

/** `/name` — mirrors Pi RPC `set_session_name`. */
export const agentSetSessionNameRequestSchema = z
  .object({
    type: z.literal("agent_set_session_name_request"),
    requestId: z.string(),
    agentId: z.string(),
    name: z.string(),
  })
  .passthrough();
export type AgentSetSessionNameRequest = z.infer<typeof agentSetSessionNameRequestSchema>;

export const agentSetSessionNameResponseSchema = z
  .object({
    type: z.literal("agent_set_session_name_response"),
    requestId: z.string(),
    payload: z.object({}).passthrough().optional(),
  })
  .passthrough();
export type AgentSetSessionNameResponse = z.infer<typeof agentSetSessionNameResponseSchema>;

/** `/export` — mirrors Pi RPC `export_html`. */
export const agentExportHtmlRequestSchema = z
  .object({
    type: z.literal("agent_export_html_request"),
    requestId: z.string(),
    agentId: z.string(),
    outputPath: z.string().optional(),
  })
  .passthrough();
export type AgentExportHtmlRequest = z.infer<typeof agentExportHtmlRequestSchema>;

export const agentExportHtmlResponseSchema = z
  .object({
    type: z.literal("agent_export_html_response"),
    requestId: z.string(),
    payload: z.object({ path: z.string() }).passthrough(),
  })
  .passthrough();
export type AgentExportHtmlResponse = z.infer<typeof agentExportHtmlResponseSchema>;

/** `/model` (set) — mirrors Pi RPC `set_model`. Model payload shape varies by provider. */
export const agentSetModelRequestSchema = z
  .object({
    type: z.literal("agent_set_model_request"),
    requestId: z.string(),
    agentId: z.string(),
    provider: z.string(),
    modelId: z.string(),
  })
  .passthrough();
export type AgentSetModelRequest = z.infer<typeof agentSetModelRequestSchema>;

export const agentSetModelResponseSchema = z
  .object({
    type: z.literal("agent_set_model_response"),
    requestId: z.string(),
    payload: z.object({}).passthrough(),
  })
  .passthrough();
export type AgentSetModelResponse = z.infer<typeof agentSetModelResponseSchema>;

/** `/model` (cycle) — mirrors Pi RPC `cycle_model`. */
export const agentCycleModelRequestSchema = z
  .object({
    type: z.literal("agent_cycle_model_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentCycleModelRequest = z.infer<typeof agentCycleModelRequestSchema>;

export const agentCycleModelResponseSchema = z
  .object({
    type: z.literal("agent_cycle_model_response"),
    requestId: z.string(),
    payload: z
      .object({
        model: z.unknown().nullable().optional(),
        thinkingLevel: z.string().optional(),
        isScoped: z.boolean().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentCycleModelResponse = z.infer<typeof agentCycleModelResponseSchema>;
/** Thinking level (set) — sprint-070. `level` is a dynamic string (per-model discovery), not an
 * enum, matching `agentSessionConfigSchema.thinkingOptionId`'s convention. The response's
 * `payload.level` is the EFFECTIVE (possibly Pi-clamped) level, never the requested one. */
export const agentSetThinkingRequestSchema = z
  .object({
    type: z.literal("agent_set_thinking_request"),
    requestId: z.string(),
    agentId: z.string(),
    level: z.string(),
  })
  .passthrough();
export type AgentSetThinkingRequest = z.infer<typeof agentSetThinkingRequestSchema>;

export const agentSetThinkingResponseSchema = z
  .object({
    type: z.literal("agent_set_thinking_response"),
    requestId: z.string(),
    payload: z
      .object({
        agentId: z.string(),
        /** Effective level after provider clamping. */
        level: z.string(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentSetThinkingResponse = z.infer<typeof agentSetThinkingResponseSchema>;

/** Thinking levels (list) — sprint-070. Live sessions only; drafts answer from the model
 * catalogue client-side (features/thinking-level-selector.md § Level discovery). */
export const agentThinkingLevelsRequestSchema = z
  .object({
    type: z.literal("agent_thinking_levels_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentThinkingLevelsRequest = z.infer<typeof agentThinkingLevelsRequestSchema>;

export const agentThinkingLevelsResponseSchema = z
  .object({
    type: z.literal("agent_thinking_levels_response"),
    requestId: z.string(),
    payload: z
      .object({
        agentId: z.string(),
        levels: z.array(z.string()),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentThinkingLevelsResponse = z.infer<typeof agentThinkingLevelsResponseSchema>;

/** `/copy` — mirrors Pi RPC `get_last_assistant_text`. */
export const agentLastAssistantTextRequestSchema = z
  .object({
    type: z.literal("agent_last_assistant_text_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentLastAssistantTextRequest = z.infer<typeof agentLastAssistantTextRequestSchema>;

export const agentLastAssistantTextResponseSchema = z
  .object({
    type: z.literal("agent_last_assistant_text_response"),
    requestId: z.string(),
    payload: z.object({ text: z.string().nullable() }).passthrough(),
  })
  .passthrough();
export type AgentLastAssistantTextResponse = z.infer<typeof agentLastAssistantTextResponseSchema>;

// ===========================================================================
// Steering (steer_agent / follow_up_agent) — inject a message into a LIVE turn
// (Pi RPC `steer` / `follow_up`, docs/rpc.md). Fire-and-forget like interrupt_agent:
// does not start a new turn or change agent status. Delivery is confirmed by a
// `queue_update` stream event, not by the response payload.
// ===========================================================================

export const steerAgentRequestSchema = z
  .object({
    type: z.literal("steer_agent_request"),
    requestId: z.string(),
    agentId: z.string(),
    message: z.string(),
    images: z.array(imageAttachmentSchema).optional(),
    clientMessageId: z.string().optional(),
  })
  .passthrough();
export type SteerAgentRequest = z.infer<typeof steerAgentRequestSchema>;

export const steerAgentResponseSchema = z
  .object({
    type: z.literal("steer_agent_response"),
    requestId: z.string(),
    agentId: z.string(),
    ok: z.boolean(),
  })
  .passthrough();
export type SteerAgentResponse = z.infer<typeof steerAgentResponseSchema>;

export const followUpAgentRequestSchema = z
  .object({
    type: z.literal("follow_up_agent_request"),
    requestId: z.string(),
    agentId: z.string(),
    message: z.string(),
    images: z.array(imageAttachmentSchema).optional(),
    clientMessageId: z.string().optional(),
  })
  .passthrough();
export type FollowUpAgentRequest = z.infer<typeof followUpAgentRequestSchema>;

export const followUpAgentResponseSchema = z
  .object({
    type: z.literal("follow_up_agent_response"),
    requestId: z.string(),
    agentId: z.string(),
    ok: z.boolean(),
  })
  .passthrough();
export type FollowUpAgentResponse = z.infer<typeof followUpAgentResponseSchema>;

// Queue controls (feature `steeringControls`): take a queued message back, or cancel the running
// turn and send queued message(s) now. Outcomes are answers with a closed `reason`, not rpc_error.

export const steerRetractRequestSchema = z
  .object({
    type: z.literal("steer_retract_request"),
    requestId: z.string(),
    agentId: z.string(),
    messageId: z.string(),
  })
  .passthrough();
export type SteerRetractRequest = z.infer<typeof steerRetractRequestSchema>;

export const steerRetractResponseSchema = z
  .object({
    type: z.literal("steer_retract_response"),
    requestId: z.string(),
    agentId: z.string(),
    ok: z.boolean(),
    /** `ok: true`: the retracted message's text. */
    text: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
    /** `ok: false`: the agent already took the message. */
    reason: z.enum(["not_queued"]).optional(),
  })
  .passthrough();
export type SteerRetractResponse = z.infer<typeof steerRetractResponseSchema>;

export const steerForceRequestSchema = z
  .object({
    type: z.literal("steer_force_request"),
    requestId: z.string(),
    agentId: z.string(),
    /** Absent: the oldest message Pi Studio queued. */
    messageId: z.string().optional(),
  })
  .passthrough();
export type SteerForceRequest = z.infer<typeof steerForceRequestSchema>;

export const steerForceResponseSchema = z
  .object({
    type: z.literal("steer_force_response"),
    requestId: z.string(),
    agentId: z.string(),
    ok: z.boolean(),
    /** `ok: false`; `busy` also carries the message `text` / `images` handed back. */
    reason: z.enum(["not_queued", "compacting", "cancel_timeout", "busy"]).optional(),
    text: z.string().optional(),
    images: z.array(imageAttachmentSchema).optional(),
  })
  .passthrough();
export type SteerForceResponse = z.infer<typeof steerForceResponseSchema>;

// ===========================================================================
// Command discovery (agent_list_commands) — surfaces Pi's `get_commands`: user/project-authored
// extension commands (`pi.registerCommand()`), prompt templates (`.pi/agent/prompts/*.md`), and
// skills (`.pi/agent/skills/<name>/SKILL.md`). Disjoint from the built-in slash-command RPCs above
// (Pi's own structured commands are never returned by `get_commands`). Read-only, session-scoped.
// ===========================================================================

export const agentCommandDescriptorSchema = z
  .object({
    name: z.string(),
    id: z.string().optional(),
    description: z.string().optional(),
    source: z.enum(["extension", "prompt", "skill"]).optional(),
    scope: z.enum(["user", "project", "temporary"]).optional(),
    path: z.string().optional(),
  })
  .passthrough();
export type AgentCommandDescriptor = z.infer<typeof agentCommandDescriptorSchema>;

/** Surfaces Pi's `get_commands` RPC: extension/prompt/skill discovery for a live session. */
export const agentListCommandsRequestSchema = z
  .object({
    type: z.literal("agent_list_commands_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentListCommandsRequest = z.infer<typeof agentListCommandsRequestSchema>;

export const agentListCommandsResponseSchema = z
  .object({
    type: z.literal("agent_list_commands_response"),
    requestId: z.string(),
    payload: z
      .object({
        commands: z.array(agentCommandDescriptorSchema),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentListCommandsResponse = z.infer<typeof agentListCommandsResponseSchema>;

// ===========================================================================
// Extension packs (sprint-057, sprint-056 preinstalled-extensions.md § RPC surface) — read curated-
// pack state and change the selection over the wire. No push/broadcast type: sync is
// request-triggered and the response carries the result (the `checkout_status_update` per-session
// `send()` family is the precedent to copy if live progress is ever wanted, not a new mechanism).
// ===========================================================================

/**
 * Documents today's values for `EntryInfo.status`. Structurally mirrors
 * `packages/server/src/extensions/sync-planner.ts`'s `EntryStatus` — duplicated deliberately
 * (protocol keeps zero workspace imports, root invariant 2); task-003 maps between them. The wire
 * field itself is `z.string()`, never a narrowed enum: an older client must still parse a status
 * value a later daemon introduces (append-only rule).
 */
export type EntryStatus =
  | "installed"
  | "pending"
  | "failed"
  | "user_removed"
  | "user_modified"
  | "deprecated";

/**
 * Documents today's values for `SyncReport.outcome` / `lastSync.outcome`. The wire field is
 * `z.string()` for the same forward-compat reason as {@link EntryStatus} — the server already
 * commits to this for the persisted form (`ExtensionsDescribe.lastSync.outcome`,
 * `packages/server/src/extensions/extensions-service.ts`), since a persisted future outcome must
 * round-trip through an older daemon.
 */
export type SyncOutcome = "ok" | "noop" | "partial" | "failed" | "skipped";

export const extensionEntryInfoSchema = z
  .object({
    source: z.string(),
    identity: z.string(),
    addedIn: z.string(),
    deprecated: z.boolean().optional(),
    /** {@link EntryStatus} today; plain string on the wire (see above). */
    status: z.string(),
    lastError: z
      .object({
        at: z.string(),
        attempts: z.number(),
        /** `ExtensionFailureReason` today (`sync-executor.ts`); plain string, same reason. */
        reason: z.string(),
        message: z.string(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type ExtensionEntryInfo = z.infer<typeof extensionEntryInfoSchema>;

/**
 * A pack prerequisite's state (features/managed-python.md § Catalog and state). `state` is a plain
 * string for forward-compat: `host | installing | ready | failed | off` today.
 */
export const prerequisiteStateSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    state: z.string(),
    path: z.string().optional(),
    step: z.string().optional(),
    pythonVersion: z.string().optional(),
    setId: z.string().optional(),
    reason: z.string().optional(),
    message: z.string().optional(),
    command: z.string().optional(),
    retryAt: z.string().optional(),
  })
  .passthrough();
export type PrerequisiteState = z.infer<typeof prerequisiteStateSchema>;

export const extensionPackInfoSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    description: z.string(),
    packages: z.array(extensionEntryInfoSchema),
    prerequisites: z.array(prerequisiteStateSchema).optional(),
  })
  .passthrough();
export type ExtensionPackInfo = z.infer<typeof extensionPackInfoSchema>;

/** One failed install within a triggered sync run. */
export const extensionSyncFailureSchema = z
  .object({
    identity: z.string(),
    source: z.string(),
    pack: z.string(),
    /** `ExtensionFailureReason` today; plain string, same forward-compat reason as above. */
    reason: z.string(),
    /** `"install" | "remove"` today; plain string for forward-compat. */
    action: z.string().optional(),
    message: z.string(),
  })
  .passthrough();

/** The full result of a triggered sync run — returned only as an RPC response field, never
 *  persisted as-is (see {@link extensionsLastSyncSummarySchema}). */
export const extensionSyncReportSchema = z
  .object({
    at: z.string(),
    /** {@link SyncOutcome} today; plain string on the wire. */
    outcome: z.string(),
    installed: z.array(z.string()),
    /** Identities uninstalled by this run (deselected packs' exclusive entries). */
    removed: z.array(z.string()).optional(),
    /** Prerequisite states after this run. They never change {@link SyncOutcome}. */
    prerequisites: z
      .array(
        z
          .object({ id: z.string(), state: z.string(), reason: z.string().optional() })
          .passthrough(),
      )
      .optional(),
    /** Entries left alone because they are not as Pi Studio installed them (changed by hand). */
    kept: z
      .array(z.object({ identity: z.string(), source: z.string(), pack: z.string() }).passthrough())
      .optional(),
    failures: z.array(extensionSyncFailureSchema),
  })
  .passthrough();
export type ExtensionSyncReport = z.infer<typeof extensionSyncReportSchema>;

/**
 * `lastSync` is a **summary**, not a report: only `{ at, outcome }` is ever persisted
 * (`extensions-state.json`), so promising a full {@link ExtensionSyncReport} here would be a lie
 * after any daemon restart. No `installed`/`failures` fields — do not widen this to the report shape.
 */
export const extensionsLastSyncSummarySchema = z
  .object({
    at: z.string(),
    /** {@link SyncOutcome} today; plain string on the wire. */
    outcome: z.string(),
  })
  .passthrough();

export const extensionPacksListRequestSchema = z
  .object({
    type: z.literal("extension_packs_list_request"),
    requestId: z.string(),
  })
  .passthrough();
export type ExtensionPacksListRequest = z.infer<typeof extensionPacksListRequestSchema>;

export const extensionPacksListResponseSchema = z
  .object({
    type: z.literal("extension_packs_list_response"),
    requestId: z.string(),
    autoSync: z.boolean(),
    selected: z.array(z.string()),
    packs: z.array(extensionPackInfoSchema),
    lastSync: extensionsLastSyncSummarySchema.optional(),
    /** A sync run is executing right now (any client's). */
    syncInProgress: z.boolean().optional(),
  })
  .passthrough();
export type ExtensionPacksListResponse = z.infer<typeof extensionPacksListResponseSchema>;

/**
 * `packs` is optional; its **absence** is the manual-sync trigger. Present ⇒ change the selection
 * and sync. Absent ⇒ change nothing, run an ungated manual sync — this is what carries
 * `pi-studio extensions sync` (task-005), which must keep working even with `autoSync: false`.
 */
export const extensionPacksSetRequestSchema = z
  .object({
    type: z.literal("extension_packs_set_request"),
    requestId: z.string(),
    packs: z.array(z.string()).optional(),
  })
  .passthrough();
export type ExtensionPacksSetRequest = z.infer<typeof extensionPacksSetRequestSchema>;

/**
 * `ok`/`error` are domain fields, not `rpc_error` — a handler cannot express a domain failure
 * (e.g. an unknown pack slug) through `rpc_error`, which carries only transport-level codes
 * (mirrors `file_watch_subscribe_response`'s `ok: false, error: "…"` idiom). `report` is optional
 * for the same reason: a rejected request ran no sync.
 */
export const extensionPacksSetResponseSchema = z
  .object({
    type: z.literal("extension_packs_set_response"),
    requestId: z.string(),
    autoSync: z.boolean(),
    selected: z.array(z.string()),
    packs: z.array(extensionPackInfoSchema),
    lastSync: extensionsLastSyncSummarySchema.optional(),
    syncInProgress: z.boolean().optional(),
    ok: z.boolean(),
    error: z.string().optional(),
    report: extensionSyncReportSchema.optional(),
  })
  .passthrough();
export type ExtensionPacksSetResponse = z.infer<typeof extensionPacksSetResponseSchema>;

/**
 * Update the installed Pi packages: the daemon runs `pi update --extensions`, which updates every
 * unpinned Pi package on its host (the packs' and any other), after any sync or other change to
 * Pi's packages in progress. Answered once the update has ended.
 */
export const extensionsUpdateRequestSchema = z
  .object({
    type: z.literal("extensions_update_request"),
    requestId: z.string(),
  })
  .passthrough();
export type ExtensionsUpdateRequest = z.infer<typeof extensionsUpdateRequestSchema>;

/**
 * The list-response fields as they are after the update, plus its outcome. `ok`/`error` are domain
 * fields, never `rpc_error`; `error` is the reason, with pi's stderr tail redacted.
 */
export const extensionsUpdateResponseSchema = z
  .object({
    type: z.literal("extensions_update_response"),
    requestId: z.string(),
    autoSync: z.boolean(),
    selected: z.array(z.string()),
    packs: z.array(extensionPackInfoSchema),
    lastSync: extensionsLastSyncSummarySchema.optional(),
    syncInProgress: z.boolean().optional(),
    ok: z.boolean(),
    error: z.string().optional(),
  })
  .passthrough();
export type ExtensionsUpdateResponse = z.infer<typeof extensionsUpdateResponseSchema>;

// ===========================================================================
// Provider auth (sprint-055, features/provider-auth-rpc.md) — remote-driven Pi login flows.
// Five request/response pairs get real schemas + union membership (durable, multi-client RPC
// surface). The per-session progress push, `provider_auth_flow_event`, is deliberately NOT a
// union member — like `checkout_status_update`/`file_changed`, it rides
// `sessionMessageBaseSchema`'s passthrough fallback. Do not "fix" that by adding a schema for it.
//
// Every response requires `ok`; a domain failure is `{ ok: false, error: "<reason>" }` in the
// payload, never a chosen `rpc_error` code (`ws/router.ts` emits only transport-level codes:
// `unknown_message_type`, `handler_error`, `shutting_down` and `too_many_requests`; `code` is an
// open string).
// ===========================================================================

export const providerAuthTypeSchema = z.enum(["api_key", "oauth"]);
export type ProviderAuthType = z.infer<typeof providerAuthTypeSchema>;

/** One provider's auth capability + current state (`configured: "unknown"` = a bounded
 *  `checkAuth()` timed out — see sprint-054's `checkAuthBounded` precedent). */
export const providerAuthInfoSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    authTypes: z.array(providerAuthTypeSchema),
    oauthLoginLabel: z.string().optional(),
    oauthIsSubscription: z.boolean().optional(),
    configured: z.union([z.boolean(), z.literal("unknown")]),
    configuredType: providerAuthTypeSchema.optional(),
    configuredSource: z.string().optional(),
    /** Present when the provider is a custom OpenAI-compatible endpoint in Pi's `models.json`
     *  (`provider_custom_save_request` writes one): the row can be edited and removed. */
    customEndpoint: z
      .object({ baseUrl: z.string(), modelCount: z.number() })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type ProviderAuthInfo = z.infer<typeof providerAuthInfoSchema>;

export const providerAuthListRequestSchema = z
  .object({
    type: z.literal("provider_auth_list_request"),
    requestId: z.string(),
  })
  .passthrough();
export type ProviderAuthListRequest = z.infer<typeof providerAuthListRequestSchema>;

export const providerAuthListResponseSchema = z
  .object({
    type: z.literal("provider_auth_list_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        providers: z.array(providerAuthInfoSchema).default([]),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type ProviderAuthListResponse = z.infer<typeof providerAuthListResponseSchema>;

export const providerAuthLoginRequestSchema = z
  .object({
    type: z.literal("provider_auth_login_request"),
    requestId: z.string(),
    provider: z.string(),
    authType: providerAuthTypeSchema,
  })
  .passthrough();
export type ProviderAuthLoginRequest = z.infer<typeof providerAuthLoginRequestSchema>;

export const providerAuthLoginResponseSchema = z
  .object({
    type: z.literal("provider_auth_login_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        flowId: z.string().optional(),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type ProviderAuthLoginResponse = z.infer<typeof providerAuthLoginResponseSchema>;

export const providerAuthRespondRequestSchema = z
  .object({
    type: z.literal("provider_auth_respond_request"),
    requestId: z.string(),
    flowId: z.string(),
    promptId: z.string(),
    value: z.string(),
  })
  .passthrough();
export type ProviderAuthRespondRequest = z.infer<typeof providerAuthRespondRequestSchema>;

export const providerAuthRespondResponseSchema = z
  .object({
    type: z.literal("provider_auth_respond_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type ProviderAuthRespondResponse = z.infer<typeof providerAuthRespondResponseSchema>;

export const providerAuthCancelRequestSchema = z
  .object({
    type: z.literal("provider_auth_cancel_request"),
    requestId: z.string(),
    flowId: z.string(),
  })
  .passthrough();
export type ProviderAuthCancelRequest = z.infer<typeof providerAuthCancelRequestSchema>;

/** Idempotent — `ok: true` even when the named flow was already gone. */
export const providerAuthCancelResponseSchema = z
  .object({
    type: z.literal("provider_auth_cancel_response"),
    requestId: z.string(),
    payload: z.object({ ok: z.boolean() }).passthrough(),
  })
  .passthrough();
export type ProviderAuthCancelResponse = z.infer<typeof providerAuthCancelResponseSchema>;

export const providerAuthLogoutRequestSchema = z
  .object({
    type: z.literal("provider_auth_logout_request"),
    requestId: z.string(),
    provider: z.string(),
  })
  .passthrough();
export type ProviderAuthLogoutRequest = z.infer<typeof providerAuthLogoutRequestSchema>;

/** `stillConfigured` flags an ambient credential (e.g. an env var) surviving the logout. */
export const providerAuthLogoutResponseSchema = z
  .object({
    type: z.literal("provider_auth_logout_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        stillConfigured: z.boolean().optional(),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type ProviderAuthLogoutResponse = z.infer<typeof providerAuthLogoutResponseSchema>;

// ---------------------------------------------------------------------------
// Custom OpenAI-compatible providers. The daemon writes the provider into Pi's `models.json`
// (`api: "openai-completions"`) with the model list it fetched from `<baseUrl>/models`, and stores
// the API key as a Pi credential in `auth.json`. Saving an existing provider again fetches its
// model list again. Domain failures are `{ ok: false, error, message? }`:
// `invalid_name`, `invalid_base_url`, `provider_exists`, `unknown_provider` (not a custom provider),
// `models_json_unreadable`, `models_fetch_failed`, `no_models`, `write_failed`, `key_not_saved`
// (the provider was written but its key was not stored), `provider_auth_unavailable`.
// ---------------------------------------------------------------------------

export const providerCustomSaveRequestSchema = z
  .object({
    type: z.literal("provider_custom_save_request"),
    requestId: z.string(),
    /** The provider to edit; absent creates one, its id derived from `name`. */
    provider: z.string().optional(),
    name: z.string(),
    baseUrl: z.string(),
    /** Absent or empty: keep the stored key (edit) or use no key (create). */
    apiKey: z.string().optional(),
  })
  .passthrough();
export type ProviderCustomSaveRequest = z.infer<typeof providerCustomSaveRequestSchema>;

export const providerCustomSaveResultSchema = z
  .object({
    ok: z.boolean(),
    /** The saved provider's id. */
    provider: z.string().optional(),
    /** The model ids the endpoint listed, now in `models.json`. */
    models: z.array(z.string()).optional(),
    error: z.string().optional(),
    /** Human-readable detail of `error` (an HTTP status, a parse failure); never the key. */
    message: z.string().optional(),
  })
  .passthrough();
export type ProviderCustomSaveResult = z.infer<typeof providerCustomSaveResultSchema>;

export const providerCustomSaveResponseSchema = z
  .object({
    type: z.literal("provider_custom_save_response"),
    requestId: z.string(),
    payload: providerCustomSaveResultSchema,
  })
  .passthrough();
export type ProviderCustomSaveResponse = z.infer<typeof providerCustomSaveResponseSchema>;

export const providerCustomRemoveRequestSchema = z
  .object({
    type: z.literal("provider_custom_remove_request"),
    requestId: z.string(),
    provider: z.string(),
  })
  .passthrough();
export type ProviderCustomRemoveRequest = z.infer<typeof providerCustomRemoveRequestSchema>;

/** Removes the `models.json` entry and the stored key. */
export const providerCustomRemoveResultSchema = z
  .object({
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough();
export type ProviderCustomRemoveResult = z.infer<typeof providerCustomRemoveResultSchema>;

export const providerCustomRemoveResponseSchema = z
  .object({
    type: z.literal("provider_custom_remove_response"),
    requestId: z.string(),
    payload: providerCustomRemoveResultSchema,
  })
  .passthrough();
export type ProviderCustomRemoveResponse = z.infer<typeof providerCustomRemoveResponseSchema>;

// ===========================================================================
// Viewer settings — additive, new in sprint-073
//
// Durable, multi-client, per-viewer enable/disable state, owned by the daemon (not
// `localStorage`) so two clients talking to the same daemon
// never disagree about which viewers exist. Real `sessionMessageSchema` union members — the
// `provider_auth_*` posture — not the `sessionMessageBaseSchema` passthrough fallback used by
// `checkout_status_update` / `file_changed` / `provider_auth_flow_event`, because the push
// (`viewer_settings_update`) carries the same durable document the RPCs do and every client
// parses it on a hot path (unlike `provider_auth_flow_event`, which stays a passthrough push).
//
// The daemon has zero plugin knowledge: `viewers` is an open record keyed by whatever id a
// client sends (no enum, ever), and `config` is an opaque `z.unknown()` blob it never interprets
// — same posture as `agent_ui_request`'s `payload`.
// ===========================================================================

export const viewerSettingsEntrySchema = z
  .object({
    enabled: z.boolean(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type ViewerSettingsEntry = z.infer<typeof viewerSettingsEntrySchema>;

export const viewerSettingsSchema = z
  .object({
    version: z.literal(1).default(1),
    viewers: z.record(z.string(), viewerSettingsEntrySchema).default({}),
  })
  .passthrough();
export type ViewerSettings = z.infer<typeof viewerSettingsSchema>;

export const viewerSettingsGetRequestSchema = z
  .object({
    type: z.literal("viewer_settings_get_request"),
    requestId: z.string(),
  })
  .passthrough();
export type ViewerSettingsGetRequest = z.infer<typeof viewerSettingsGetRequestSchema>;

export const viewerSettingsGetResponseSchema = z
  .object({
    type: z.literal("viewer_settings_get_response"),
    requestId: z.string(),
    payload: z
      .object({
        settings: viewerSettingsSchema,
      })
      .passthrough(),
  })
  .passthrough();
export type ViewerSettingsGetResponse = z.infer<typeof viewerSettingsGetResponseSchema>;

/** A patch entry's fields are both optional — a config-only patch must not have to restate
 * `enabled`, and vice versa. Deliberately not a reuse of `viewerSettingsEntrySchema`, whose
 * `enabled` is required. */
export const viewerSettingsPatchEntrySchema = z
  .object({
    enabled: z.boolean().optional(),
    config: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type ViewerSettingsPatchEntry = z.infer<typeof viewerSettingsPatchEntrySchema>;

export const viewerSettingsSetRequestSchema = z
  .object({
    type: z.literal("viewer_settings_set_request"),
    requestId: z.string(),
    patch: z.record(z.string(), viewerSettingsPatchEntrySchema),
  })
  .passthrough();
export type ViewerSettingsSetRequest = z.infer<typeof viewerSettingsSetRequestSchema>;

/** `payload.settings` is the effective document after the merge, not an echo of the patch. */
export const viewerSettingsSetResponseSchema = z
  .object({
    type: z.literal("viewer_settings_set_response"),
    requestId: z.string(),
    payload: z
      .object({
        settings: viewerSettingsSchema,
      })
      .passthrough(),
  })
  .passthrough();
export type ViewerSettingsSetResponse = z.infer<typeof viewerSettingsSetResponseSchema>;

/** Broadcast, no `requestId` — every connected client refreshes its cached document. */
export const viewerSettingsUpdateSchema = z
  .object({
    type: z.literal("viewer_settings_update"),
    settings: viewerSettingsSchema,
  })
  .passthrough();
export type ViewerSettingsUpdate = z.infer<typeof viewerSettingsUpdateSchema>;

// ===========================================================================
// Context settings — daemon-wide automatic-compaction policy (`contextSettings`). `thresholdPercent`
// is -1 (use Pi's own default) or 10-95; `thresholdTokens` is -1 (off) or 25,000-500,000. Both
// RPCs answer the EFFECTIVE values; an out-of-range set is `rpc_error invalid`. The
// `context_settings_update` broadcast carries the same document to every session.
// ===========================================================================

export const contextMethodOrderSchema = z.enum(["shake_then_summarize", "summarize_only"]);
export type ContextMethodOrder = z.infer<typeof contextMethodOrderSchema>;

const thresholdPercentSchema = z.union([z.literal(-1), z.number().int().min(10).max(95)]);
const thresholdTokensSchema = z.union([z.literal(-1), z.number().int().min(25_000).max(500_000)]);

export const contextCompactionSettingsSchema = z
  .object({
    enabled: z.boolean(),
    methodOrder: contextMethodOrderSchema,
    thresholdPercent: thresholdPercentSchema,
    thresholdTokens: thresholdTokensSchema,
  })
  .passthrough();
export type ContextCompactionSettings = z.infer<typeof contextCompactionSettingsSchema>;

export const contextCompactionSettingsPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    methodOrder: contextMethodOrderSchema.optional(),
    thresholdPercent: thresholdPercentSchema.optional(),
    thresholdTokens: thresholdTokensSchema.optional(),
  })
  .passthrough();
export type ContextCompactionSettingsPatch = z.infer<typeof contextCompactionSettingsPatchSchema>;

export const contextSettingsRequestSchema = z
  .object({
    type: z.literal("context_settings_request"),
    requestId: z.string(),
  })
  .passthrough();
export type ContextSettingsRequest = z.infer<typeof contextSettingsRequestSchema>;

export const contextSettingsResponseSchema = z
  .object({
    type: z.literal("context_settings_response"),
    requestId: z.string(),
    payload: z.object({ compaction: contextCompactionSettingsSchema }).passthrough(),
  })
  .passthrough();
export type ContextSettingsResponse = z.infer<typeof contextSettingsResponseSchema>;

export const contextSettingsSetRequestSchema = z
  .object({
    type: z.literal("context_settings_set_request"),
    requestId: z.string(),
    compaction: contextCompactionSettingsPatchSchema,
  })
  .passthrough();
export type ContextSettingsSetRequest = z.infer<typeof contextSettingsSetRequestSchema>;

/** Broadcast, no `requestId` — every connected client refreshes its cached settings. */
export const contextSettingsUpdateSchema = z
  .object({
    type: z.literal("context_settings_update"),
    compaction: contextCompactionSettingsSchema,
  })
  .passthrough();
export type ContextSettingsUpdate = z.infer<typeof contextSettingsUpdateSchema>;

// ===========================================================================
// Daemon status (swe/features/daemon-status-rpc.md) — read-only process observability:
// one-shot `daemon_status_request`, plus a per-session subscription that pushes
// `daemon_status_update` every 5 s to subscribers only. The gating flag
// is `daemonObservability` (shared with the log family); `daemonStatusRpc` stays untouched and
// handler-less. `transport` is a strict enum: both values are daemon-defined.
// ===========================================================================

export const daemonClientInfoSchema = z
  .object({
    clientId: z.string(),
    clientType: z.string(),
    appVersion: z.string().optional(),
    /** The hello's `platform`, when the client sent one. */
    platform: z.string().optional(),
    connectedAt: z.number(),
    remoteAddress: z.string().optional(),
    /** Only `"direct"` is sent; `"relay"` stays so that the field is never narrowed. */
    transport: z.enum(["direct", "relay"]),
  })
  .passthrough();
export type DaemonClientInfo = z.infer<typeof daemonClientInfoSchema>;

export const daemonStatusSchema = z
  .object({
    version: z.string(),
    startedAt: z.number(),
    uptimeMs: z.number(),
    pid: z.number(),
    nodeVersion: z.string(),
    memory: z
      .object({ rss: z.number(), heapUsed: z.number(), heapTotal: z.number() })
      .passthrough(),
    cpuPercent: z.number(),
    eventLoopLagMs: z.number(),
    agentsByStatus: z.record(z.string(), z.number()),
    clients: z.array(daemonClientInfoSchema),
  })
  .passthrough();
export type DaemonStatus = z.infer<typeof daemonStatusSchema>;

export const daemonStatusRequestSchema = z
  .object({
    type: z.literal("daemon_status_request"),
    requestId: z.string(),
  })
  .passthrough();
export type DaemonStatusRequest = z.infer<typeof daemonStatusRequestSchema>;

export const daemonStatusResponseSchema = z
  .object({
    type: z.literal("daemon_status_response"),
    requestId: z.string(),
    payload: daemonStatusSchema,
  })
  .passthrough();
export type DaemonStatusResponse = z.infer<typeof daemonStatusResponseSchema>;

export const daemonStatusSubscribeRequestSchema = z
  .object({
    type: z.literal("daemon_status_subscribe_request"),
    requestId: z.string(),
  })
  .passthrough();
export type DaemonStatusSubscribeRequest = z.infer<typeof daemonStatusSubscribeRequestSchema>;

export const daemonStatusSubscribeResponseSchema = z
  .object({
    type: z.literal("daemon_status_subscribe_response"),
    requestId: z.string(),
    payload: z.union([
      z
        .object({
          ok: z.literal(true),
          intervalMs: z.number(),
          status: daemonStatusSchema,
        })
        .passthrough(),
      z.object({ ok: z.literal(false), error: z.string() }).passthrough(),
    ]),
  })
  .passthrough();
export type DaemonStatusSubscribeResponse = z.infer<typeof daemonStatusSubscribeResponseSchema>;

export const daemonStatusUnsubscribeRequestSchema = z
  .object({
    type: z.literal("daemon_status_unsubscribe_request"),
    requestId: z.string(),
  })
  .passthrough();
export type DaemonStatusUnsubscribeRequest = z.infer<typeof daemonStatusUnsubscribeRequestSchema>;

export const daemonStatusUnsubscribeResponseSchema = z
  .object({
    type: z.literal("daemon_status_unsubscribe_response"),
    requestId: z.string(),
    payload: z.object({ ok: z.boolean() }).passthrough(),
  })
  .passthrough();
export type DaemonStatusUnsubscribeResponse = z.infer<typeof daemonStatusUnsubscribeResponseSchema>;

/** Flat push to subscribed sessions only; carries no `requestId`. */
export const daemonStatusUpdateSchema = z
  .object({
    type: z.literal("daemon_status_update"),
    payload: daemonStatusSchema,
  })
  .passthrough();
export type DaemonStatusUpdate = z.infer<typeof daemonStatusUpdateSchema>;

// ===========================================================================
// Daemon log streaming (swe/features/daemon-log-streaming.md) — per-session, filtered,
// rate-capped tail of the daemon logger. `minLevel`/`tail` are validated daemon-side so a bad
// value yields a domain `invalid_level`/`invalid_tail` response, never an `rpc_error`; the
// request schema is therefore deliberately loose on those two fields. `LogLine.level` is an open
// string (the six pino names today) so a future level still parses.
// ===========================================================================

export const logLineSchema = z
  .object({
    time: z.number(),
    level: z.string(),
    msg: z.string(),
    fields: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
export type LogLine = z.infer<typeof logLineSchema>;

export const daemonLogsSubscribeRequestSchema = z
  .object({
    type: z.literal("daemon_logs_subscribe_request"),
    requestId: z.string(),
    minLevel: z.string(),
    tail: z.number().optional(),
  })
  .passthrough();
export type DaemonLogsSubscribeRequest = z.infer<typeof daemonLogsSubscribeRequestSchema>;

export const daemonLogsSubscribeResponseSchema = z
  .object({
    type: z.literal("daemon_logs_subscribe_response"),
    requestId: z.string(),
    payload: z.union([
      z
        .object({
          ok: z.literal(true),
          minLevel: z.string(),
          effectiveLevel: z.string(),
          lines: z.array(logLineSchema),
          dropped: z.number(),
        })
        .passthrough(),
      z.object({ ok: z.literal(false), error: z.string() }).passthrough(),
    ]),
  })
  .passthrough();
export type DaemonLogsSubscribeResponse = z.infer<typeof daemonLogsSubscribeResponseSchema>;

export const daemonLogsUnsubscribeRequestSchema = z
  .object({
    type: z.literal("daemon_logs_unsubscribe_request"),
    requestId: z.string(),
  })
  .passthrough();
export type DaemonLogsUnsubscribeRequest = z.infer<typeof daemonLogsUnsubscribeRequestSchema>;

export const daemonLogsUnsubscribeResponseSchema = z
  .object({
    type: z.literal("daemon_logs_unsubscribe_response"),
    requestId: z.string(),
    payload: z.object({ ok: z.boolean() }).passthrough(),
  })
  .passthrough();
export type DaemonLogsUnsubscribeResponse = z.infer<typeof daemonLogsUnsubscribeResponseSchema>;

/** Flat push to subscribed sessions only; carries no `requestId`. `dropped` is incremental. */
export const daemonLogLinesSchema = z
  .object({
    type: z.literal("daemon_log_lines"),
    lines: z.array(logLineSchema),
    dropped: z.number(),
  })
  .passthrough();
export type DaemonLogLines = z.infer<typeof daemonLogLinesSchema>;

// ===========================================================================
// Daemon self-update (swe/features/self-update.md § RPCs and the broadcast) — flat snake_case
// family, real union members. `state.kind` is a closed discriminated union: an unknown kind is
// REJECTED (the whole message fails to parse), so a new kind needs a new client first. Every
// object is `.passthrough()` so fields are only ever added. `code`, `reason`, `checkError`,
// `outcome` and the apply `error` are plain strings, documented in the spec, never enums.
// ===========================================================================

export const daemonUpdateInstallKindSchema = z.enum([
  "npm-global",
  "docker",
  "source",
  "unknown",
  "binary",
]);
export type DaemonUpdateInstallKind = z.infer<typeof daemonUpdateInstallKindSchema>;

export const daemonUpdateStateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("idle") }).passthrough(),
  z.object({ kind: z.literal("checking") }).passthrough(),
  z.object({ kind: z.literal("available"), version: z.string() }).passthrough(),
  z.object({ kind: z.literal("installing"), version: z.string() }).passthrough(),
  z.object({ kind: z.literal("updating_extensions"), version: z.string() }).passthrough(),
  z.object({ kind: z.literal("restarting"), version: z.string() }).passthrough(),
  z
    .object({
      kind: z.literal("failed"),
      version: z.string(),
      /** `"install" | "timeout" | "permission" | "network"` today. */
      code: z.string(),
      message: z.string().optional(),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("cannot_update"),
      /**
       * `docker | source | unknown_install | npm_missing | not_writable | unsupported_platform |
       * unmanaged_binary`.
       */
      reason: z.string(),
      version: z.string().optional(),
      command: z.string(),
    })
    .passthrough(),
]);
export type DaemonUpdateState = z.infer<typeof daemonUpdateStateSchema>;

export const daemonUpdateStatusSchema = z
  .object({
    currentVersion: z.string(),
    installKind: daemonUpdateInstallKindSchema,
    autoCheck: z.boolean(),
    checkedAt: z.number().optional(),
    /** `"offline" | "bad_answer"`; set by the last check only. */
    checkError: z.string().optional(),
    state: daemonUpdateStateSchema,
    lastResult: z
      .object({
        from: z.string(),
        to: z.string(),
        /** `"updated" | "rolled_back" | "failed"`. */
        outcome: z.string(),
        at: z.number(),
        message: z.string().optional(),
      })
      .passthrough()
      .optional(),
    /** Milestone 6 (D14): a version that was rolled back; automatic checks do not offer it. */
    skippedVersion: z.string().optional(),
  })
  .passthrough();
export type DaemonUpdateStatus = z.infer<typeof daemonUpdateStatusSchema>;

export const daemonUpdateStatusRequestSchema = z
  .object({ type: z.literal("daemon_update_status_request"), requestId: z.string() })
  .passthrough();
export type DaemonUpdateStatusRequest = z.infer<typeof daemonUpdateStatusRequestSchema>;

export const daemonUpdateStatusResponseSchema = z
  .object({
    type: z.literal("daemon_update_status_response"),
    requestId: z.string(),
    status: daemonUpdateStatusSchema,
  })
  .passthrough();
export type DaemonUpdateStatusResponse = z.infer<typeof daemonUpdateStatusResponseSchema>;

export const daemonUpdateCheckRequestSchema = z
  .object({ type: z.literal("daemon_update_check_request"), requestId: z.string() })
  .passthrough();
export type DaemonUpdateCheckRequest = z.infer<typeof daemonUpdateCheckRequestSchema>;

export const daemonUpdateCheckResponseSchema = z
  .object({
    type: z.literal("daemon_update_check_response"),
    requestId: z.string(),
    status: daemonUpdateStatusSchema,
  })
  .passthrough();
export type DaemonUpdateCheckResponse = z.infer<typeof daemonUpdateCheckResponseSchema>;

export const daemonUpdateApplyRequestSchema = z
  .object({ type: z.literal("daemon_update_apply_request"), requestId: z.string() })
  .passthrough();
export type DaemonUpdateApplyRequest = z.infer<typeof daemonUpdateApplyRequestSchema>;

/** `error` of a refusal: `not_available | cannot_update | in_progress` (open string). */
export const daemonUpdateApplyResponseSchema = z
  .object({
    type: z.literal("daemon_update_apply_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
  })
  .passthrough();
export type DaemonUpdateApplyResponse = z.infer<typeof daemonUpdateApplyResponseSchema>;

export const daemonUpdateSetAutoCheckRequestSchema = z
  .object({
    type: z.literal("daemon_update_set_auto_check_request"),
    requestId: z.string(),
    enabled: z.boolean(),
  })
  .passthrough();
export type DaemonUpdateSetAutoCheckRequest = z.infer<typeof daemonUpdateSetAutoCheckRequestSchema>;

export const daemonUpdateSetAutoCheckResponseSchema = z
  .object({
    type: z.literal("daemon_update_set_auto_check_response"),
    requestId: z.string(),
    status: daemonUpdateStatusSchema,
  })
  .passthrough();
export type DaemonUpdateSetAutoCheckResponse = z.infer<
  typeof daemonUpdateSetAutoCheckResponseSchema
>;

/** Broadcast to every session on every change and right after `server_info`; no `requestId`. */
export const daemonUpdateStatusPushSchema = z
  .object({ type: z.literal("daemon_update_status"), status: daemonUpdateStatusSchema })
  .passthrough();
export type DaemonUpdateStatusPush = z.infer<typeof daemonUpdateStatusPushSchema>;

// ===========================================================================
// Skills (swe/architecture/pi-resource-management.md § Wire family `skills_*`) — sprint-075
// slice 1: list + toggle only. Preview/install/remove/update_all land in sprints 076-077 and
// reuse `skillInfoSchema`/`piPackageInfoSchema` below.
// ===========================================================================

/**
 * One resolved Agent Skill as Pi's `DefaultPackageManager.resolve()` reports it, projected to the
 * wire. `origin` documents the four values Pi emits today (`"agent_dir" | "agents_dir" |
 * "package" | "settings_path"`) but stays `z.string()` — a future Pi origin must still parse on
 * an older client/daemon pair. `removable` reflects Pi's own rule (e.g. a package-owned skill
 * isn't independently removable); the daemon never re-derives it.
 */
export const skillInfoSchema = z
  .object({
    name: z.string(),
    description: z.string().optional(),
    path: z.string(),
    enabled: z.boolean(),
    /** `"agent_dir" | "agents_dir" | "package" | "settings_path"` today; open string on the wire. */
    origin: z.string(),
    originLabel: z.string(),
    packageSource: z.string().optional(),
    shadowedBy: z.string().optional(),
    symlinkTarget: z.string().optional(),
    provenance: z
      .object({
        source: z.string(),
        sourceUrl: z.string().optional(),
        installedAt: z.string().optional(),
      })
      .passthrough()
      .optional(),
    disableModelInvocation: z.boolean().optional(),
    warnings: z.array(z.string()).optional(),
    removable: z.boolean(),
    /** Category id; only on skills of a package with a valid skill-category catalog. */
    category: z.string().optional(),
  })
  .passthrough();
export type SkillInfo = z.infer<typeof skillInfoSchema>;

/** How many resources of each type Pi loads from one package (enabled ones only). */
export const piPackageResourcesSchema = z
  .object({
    extensions: z.number(),
    skills: z.number(),
    prompts: z.number(),
    themes: z.number(),
  })
  .passthrough();
export type PiPackageResources = z.infer<typeof piPackageResourcesSchema>;

/**
 * One skill category of a package's catalog. `enabled` is true when the category is `always` or
 * none of its folders carries its filter rule; `skillCount` counts the listed skills of the
 * category whatever their own switch.
 */
export const skillCategoryInfoSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    always: z.boolean(),
    default: z.boolean(),
    enabled: z.boolean(),
    skillCount: z.number(),
  })
  .passthrough();
export type SkillCategoryInfo = z.infer<typeof skillCategoryInfoSchema>;

/**
 * One `settings.json` `packages[]` entry resolved against disk. `kind` is how Pi treats the
 * source (an `https://` URL is `git`). `enabled` is false when the entry is switched off (every
 * resource type filtered to `[]`); `resources` counts what Pi loads from it now.
 */
export const piPackageInfoSchema = z
  .object({
    source: z.string(),
    kind: z.enum(["npm", "git", "local"]),
    identity: z.string(),
    pinned: z.boolean(),
    curated: z.boolean(),
    filtered: z.boolean(),
    skillCount: z.number(),
    enabled: z.boolean(),
    resources: piPackageResourcesSchema,
    /** Only for a package with a valid skill-category catalog (feature `skillCategories`). */
    skillCategories: z
      .object({
        setup: z.string().optional(),
        categories: z.array(skillCategoryInfoSchema),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();
export type PiPackageInfo = z.infer<typeof piPackageInfoSchema>;

export const skillsListRequestSchema = z
  .object({
    type: z.literal("skills_list_request"),
    requestId: z.string(),
  })
  .passthrough();
export type SkillsListRequest = z.infer<typeof skillsListRequestSchema>;

/**
 * `ok`/`error` are domain fields, not `rpc_error` (mirrors `extension_packs_set_response`'s
 * idiom) — e.g. a corrupt `settings.json` answers `{ok:false, error:"settings_unreadable"}`
 * rather than failing transport-level. `message` is an optional human-readable elaboration.
 */
export const skillsListResponseSchema = z
  .object({
    type: z.literal("skills_list_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsListResponse = z.infer<typeof skillsListResponseSchema>;

export const skillsSetEnabledRequestSchema = z
  .object({
    type: z.literal("skills_set_enabled_request"),
    requestId: z.string(),
    path: z.string(),
    enabled: z.boolean(),
  })
  .passthrough();
export type SkillsSetEnabledRequest = z.infer<typeof skillsSetEnabledRequestSchema>;

export const skillsSetEnabledResponseSchema = z
  .object({
    type: z.literal("skills_set_enabled_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsSetEnabledResponse = z.infer<typeof skillsSetEnabledResponseSchema>;

/**
 * Turns skill categories of one package on or off (feature `skillCategories`). `source` is as
 * listed in `packages[]`; `enabled` maps category id to its new state, ids not named are left
 * alone. Domain errors (`ok:false`): `not_found`, `no_categories`, `invalid_category`,
 * `package_off`, `settings_unreadable`.
 */
export const skillsSetCategoriesRequestSchema = z
  .object({
    type: z.literal("skills_set_categories_request"),
    requestId: z.string(),
    source: z.string(),
    enabled: z.record(z.string(), z.boolean()),
  })
  .passthrough();
export type SkillsSetCategoriesRequest = z.infer<typeof skillsSetCategoriesRequestSchema>;

export const skillsSetCategoriesResponseSchema = z
  .object({
    type: z.literal("skills_set_categories_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsSetCategoriesResponse = z.infer<typeof skillsSetCategoriesResponseSchema>;

/**
 * Broadcast, no `requestId` — every connected client re-lists. `reason` is a plain string
 * (`"mutation" | "external"` documented) so a future reason stays append-only.
 */
export const skillsChangedSchema = z
  .object({
    type: z.literal("skills_changed"),
    reason: z.string(),
  })
  .passthrough();
export type SkillsChanged = z.infer<typeof skillsChangedSchema>;

/**
 * Broadcast, no `requestId` — every connected client re-lists extension packs. `reason` is a plain
 * string so a future reason stays append-only (same idiom as `skills_changed`); `prerequisite`
 * means a prerequisite's state changed.
 */
export const extensionPacksChangedSchema = z
  .object({
    type: z.literal("extension_packs_changed"),
    reason: z.string(),
  })
  .passthrough();
export type ExtensionPacksChanged = z.infer<typeof extensionPacksChangedSchema>;

/** Removes one top-level skill by `path` (a `settings_path` entry, a symlink or a plain
 *  directory). A package-owned skill's `path` is rejected daemon-side as `not_removable`; whole
 *  packages are removed with `pi_packages_remove_request`. */
export const skillsRemoveRequestSchema = z
  .object({
    type: z.literal("skills_remove_request"),
    requestId: z.string(),
    path: z.string(),
  })
  .passthrough();
export type SkillsRemoveRequest = z.infer<typeof skillsRemoveRequestSchema>;

/**
 * `stderr` is the spawned CLI's truncated (≤2048 bytes) stderr tail when the underlying `skills
 * remove` process failed; absent on success or on a pre-spawn domain error (e.g.
 * `not_found`/`not_removable`). `ok`/`error` are domain fields, same idiom as `skills_list_response`.
 */
export const skillsRemoveResponseSchema = z
  .object({
    type: z.literal("skills_remove_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    stderr: z.string().optional(),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsRemoveResponse = z.infer<typeof skillsRemoveResponseSchema>;

/** One engine's outcome inside an `ItemResult[]` list (used by `skills_update_all_response`). */
export const itemResultSchema = z
  .object({
    target: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    stderr: z.string().optional(),
  })
  .passthrough();
export type ItemResult = z.infer<typeof itemResultSchema>;

export const skillsUpdateAllRequestSchema = z
  .object({
    type: z.literal("skills_update_all_request"),
    requestId: z.string(),
  })
  .passthrough();
export type SkillsUpdateAllRequest = z.infer<typeof skillsUpdateAllRequestSchema>;

/** One `ItemResult` per engine: today only `agent-skills` (`skills update -g -y`). Pi packages are updated by `extensions_update_request`; a client renders any `target` it gets. */
export const skillsUpdateAllResponseSchema = z
  .object({
    type: z.literal("skills_update_all_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    results: z.array(itemResultSchema),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsUpdateAllResponse = z.infer<typeof skillsUpdateAllResponseSchema>;

// ---------------------------------------------------------------------------
// Skills preview/install (sprint-077/task-002). Client-side source classification lives in
// `source-detect.ts`'s `detectSkillSource()` — the daemon always re-runs detection
// authoritatively, so neither request below carries a client-sent `kind`. Reuses
// `itemResultSchema`/`skillInfoSchema`/`piPackageInfoSchema` above.
// ---------------------------------------------------------------------------

/**
 * One installable skill found inside a `skills_repo`/`local_path` preview (never package kinds —
 * those answer `{ok:true, kind, skills: []}`, nothing to pick). `valid` means frontmatter had a
 * name + description; `exists` means `~/.agents/skills/<sanitized-name>` is already present
 * (drives the client's "Already installed — replace" checkbox).
 */
export const previewSkillSchema = z
  .object({
    name: z.string(),
    description: z.string().optional(),
    relPath: z.string(),
    warnings: z.array(z.string()).optional(),
    valid: z.boolean(),
    exists: z.boolean(),
  })
  .passthrough();
export type PreviewSkill = z.infer<typeof previewSkillSchema>;

export const skillsPreviewRequestSchema = z
  .object({
    type: z.literal("skills_preview_request"),
    requestId: z.string(),
    source: z.string(),
  })
  .passthrough();
export type SkillsPreviewRequest = z.infer<typeof skillsPreviewRequestSchema>;

/**
 * `ok`/`error` are domain fields, same idiom as every other `skills_*` response. `kind` is the
 * daemon's own `detect(source)` result (never the client's) and `source` echoes the request's
 * `source` verbatim — both present even on a domain failure (e.g. `invalid_source`), so a client
 * can still render what it tried against. `pi_npm`/`pi_git` answer `{ok:false,
 * error:"pi_package_source"}`: Pi packages are installed with `pi_packages_install_request`.
 */
export const skillsPreviewResponseSchema = z
  .object({
    type: z.literal("skills_preview_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    kind: z.string(),
    source: z.string(),
    skills: z.array(previewSkillSchema),
  })
  .passthrough();
export type SkillsPreviewResponse = z.infer<typeof skillsPreviewResponseSchema>;

/**
 * `skills` is the picked skill names from a prior preview — meaningful for `skills_repo` only
 * (irrelevant for `local_path`, which registers the whole folder). `replace` resends an
 * already-installed picked name instead of excluding it as `name_exists`. A `pi_npm`/`pi_git`
 * source is refused (`pi_package_source`): Pi packages are installed with
 * `pi_packages_install_request`.
 */
export const skillsInstallRequestSchema = z
  .object({
    type: z.literal("skills_install_request"),
    requestId: z.string(),
    source: z.string(),
    skills: z.array(z.string()).optional(),
    replace: z.boolean().optional(),
  })
  .passthrough();
export type SkillsInstallRequest = z.infer<typeof skillsInstallRequestSchema>;

/**
 * One `ItemResult` per engine outcome — one entry for `local_path` (or a refused source), one per
 * picked name for `skills_repo` (e.g. a `name_exists` exclusion still gets its own `ItemResult`).
 * `skills`/`packages` are the post-mutation list, same idiom as every other mutating `skills_*`
 * response.
 */
export const skillsInstallResponseSchema = z
  .object({
    type: z.literal("skills_install_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    results: z.array(itemResultSchema),
    skills: z.array(skillInfoSchema),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type SkillsInstallResponse = z.infer<typeof skillsInstallResponseSchema>;

// ---------------------------------------------------------------------------
// Pi packages (Settings → Extensions → Your packages). Every answer carries `ok`/`error`/`message`
// as domain fields (never `rpc_error`) and the package list as it is afterwards; a mutation's
// `stderr` is pi's redacted stderr tail. A package is named by its `PiPackageInfo.source` as
// listed (redacted); the daemon matches that and acts on the real settings entry. Changes are
// announced by `skills_changed` (a package brings skills), so clients re-list on it.
// ---------------------------------------------------------------------------

export const piPackagesListRequestSchema = z
  .object({
    type: z.literal("pi_packages_list_request"),
    requestId: z.string(),
  })
  .passthrough();
export type PiPackagesListRequest = z.infer<typeof piPackagesListRequestSchema>;

export const piPackagesListResponseSchema = z
  .object({
    type: z.literal("pi_packages_list_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type PiPackagesListResponse = z.infer<typeof piPackagesListResponseSchema>;

/** `source` is the install field's text: a source, or a `pi install …` command
 *  (`parsePiPackageSource`); the daemon parses it again. */
export const piPackagesInstallRequestSchema = z
  .object({
    type: z.literal("pi_packages_install_request"),
    requestId: z.string(),
    source: z.string(),
  })
  .passthrough();
export type PiPackagesInstallRequest = z.infer<typeof piPackagesInstallRequestSchema>;

export const piPackagesInstallResponseSchema = z
  .object({
    type: z.literal("pi_packages_install_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    stderr: z.string().optional(),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type PiPackagesInstallResponse = z.infer<typeof piPackagesInstallResponseSchema>;

export const piPackagesRemoveRequestSchema = z
  .object({
    type: z.literal("pi_packages_remove_request"),
    requestId: z.string(),
    source: z.string(),
  })
  .passthrough();
export type PiPackagesRemoveRequest = z.infer<typeof piPackagesRemoveRequestSchema>;

export const piPackagesRemoveResponseSchema = z
  .object({
    type: z.literal("pi_packages_remove_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    stderr: z.string().optional(),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type PiPackagesRemoveResponse = z.infer<typeof piPackagesRemoveResponseSchema>;

/** Off filters every resource type of the entry to `[]` (the package stays installed); on puts
 *  back the filters the entry had when it was switched off here. */
export const piPackagesSetEnabledRequestSchema = z
  .object({
    type: z.literal("pi_packages_set_enabled_request"),
    requestId: z.string(),
    source: z.string(),
    enabled: z.boolean(),
  })
  .passthrough();
export type PiPackagesSetEnabledRequest = z.infer<typeof piPackagesSetEnabledRequestSchema>;

export const piPackagesSetEnabledResponseSchema = z
  .object({
    type: z.literal("pi_packages_set_enabled_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    packages: z.array(piPackageInfoSchema),
  })
  .passthrough();
export type PiPackagesSetEnabledResponse = z.infer<typeof piPackagesSetEnabledResponseSchema>;

// ===========================================================================
// MCP servers (features/mcp-servers.md § Wire) — sprint-201, feature `mcpServers`
// ===========================================================================
// Every answer is a domain answer: `{ ok, error?, message?, … }` (`error` is an open string on the
// wire; the known codes are in `MCP_SERVERS_ERROR_CODES`), never `rpc_error`. Payload fields are
// optional because they are present when `ok` only.

/**
 * Secret display (spec D7): a value of `env`/`headers` is a `reference` only when it is `${NAME}`,
 * `Word ${NAME}` or `!command`; every other value is `set`. Secret values never cross the wire.
 */
export const secretViewSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("reference"),
      value: z.string(),
    })
    .passthrough(),
  z
    .object({
      kind: z.literal("set"),
    })
    .passthrough(),
]);
export type SecretView = z.infer<typeof secretViewSchema>;

/** Known `error` strings of the `mcp_servers_*` domain answers (open string on the wire). */
export const MCP_SERVERS_ERROR_CODES = {
  configUnreadable: "config_unreadable",
  invalid: "invalid",
  exists: "exists",
  notFound: "not_found",
  stale: "stale",
  tooLarge: "too_large",
  writeFailed: "write_failed",
  signOutFailed: "sign_out_failed",
  spawnFailed: "spawn_failed",
  notOAuth: "not_oauth",
} as const;
export type McpServersErrorCode =
  (typeof MCP_SERVERS_ERROR_CODES)[keyof typeof MCP_SERVERS_ERROR_CODES];

/**
 * One row of `mcp.json`'s `mcpServers` as the panel lists it. `valid`/`invalidReason` are the
 * daemon's Zod-mirror verdict; `name` and `entryHash` stay strings even for an invalid entry so a
 * hand-written row can still be listed. Exposures keep the stored value (the entry alias included);
 * `protocol` is a plain string for forward compatibility.
 */
export const mcpServerViewSchema = z
  .object({
    name: z.string(),
    /** sha256 hex of the stored entry's canonical JSON (keys sorted). */
    entryHash: z.string(),
    transport: z.enum(["stdio", "http"]),
    valid: z.boolean(),
    invalidReason: z.string().optional(),
    enabled: z.boolean(),
    exposure: mcpEntryExposureSchema.optional(),
    toolExposure: z.record(z.string(), mcpEntryExposureSchema).optional(),
    description: z.string().optional(),
    timeout: z.number().optional(),
    protocol: z.string().optional(),
    // stdio
    command: z.string().optional(),
    args: z.array(z.string()).optional(),
    cwd: z.string().optional(),
    env: z.record(z.string(), secretViewSchema).optional(),
    // streamable HTTP; `oauth` values are never sent
    url: z.string().optional(),
    headers: z.record(z.string(), secretViewSchema).optional(),
    authProvider: z.string().optional(),
    hasOAuthClient: z.boolean().optional(),
  })
  .passthrough();
export type McpServerView = z.infer<typeof mcpServerViewSchema>;

/** One tool of a status row; `exposure` is the resolved per-tool or per-server exposure. */
export const mcpStatusToolSchema = z
  .object({
    name: z.string(),
    exposure: mcpEntryExposureSchema,
  })
  .passthrough();
export type McpStatusTool = z.infer<typeof mcpStatusToolSchema>;

/**
 * One server row of a status snapshot. `state` is Pi's own (`connected | needs-auth | failed |
 * disconnected | disabled` today) and stays an open string; `error` is cut to 2 KiB by the daemon,
 * not by this schema.
 */
export const mcpStatusServerSchema = z
  .object({
    name: z.string(),
    state: z.string(),
    tools: z.array(mcpStatusToolSchema),
    resources: z.boolean().optional(),
    error: z.string().optional(),
    authProvider: z.string().optional(),
  })
  .passthrough();
export type McpStatusServer = z.infer<typeof mcpStatusServerSchema>;

/** Result of a `pi mcp list --json` status run (or of the 60 s cache). */
export const mcpStatusSnapshotSchema = z
  .object({
    state: z.enum(["none", "running", "ready", "unavailable"]),
    reason: z.enum(["timeout", "spawn_failed", "unparsable"]).optional(),
    checkedAt: z.number().optional(),
    durationMs: z.number().optional(),
    servers: z.array(mcpStatusServerSchema),
    configErrors: z.array(z.string()),
  })
  .passthrough();
export type McpStatusSnapshot = z.infer<typeof mcpStatusSnapshotSchema>;

export const mcpServersListRequestSchema = z
  .object({
    type: z.literal("mcp_servers_list_request"),
    requestId: z.string(),
  })
  .passthrough();
export type McpServersListRequest = z.infer<typeof mcpServersListRequestSchema>;

/** On `config_unreadable` it still carries `configPath`/`logPath` and `message` = parse error. */
export const mcpServersListResponseSchema = z
  .object({
    type: z.literal("mcp_servers_list_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    configPath: z.string().optional(),
    logPath: z.string().optional(),
    servers: z.array(mcpServerViewSchema).optional(),
    autoEnableCodemode: z.boolean().optional(),
    builtinDisabled: z.boolean().optional(),
  })
  .passthrough();
export type McpServersListResponse = z.infer<typeof mcpServersListResponseSchema>;

/** Keys of `env`/`headers` whose stored secret is kept because the form left them untyped. */
export const mcpKeepSecretsSchema = z
  .object({
    env: z.array(z.string()).optional(),
    headers: z.array(z.string()).optional(),
  })
  .passthrough();
export type McpKeepSecrets = z.infer<typeof mcpKeepSecretsSchema>;

export const mcpServersSaveRequestSchema = z
  .object({
    type: z.literal("mcp_servers_save_request"),
    requestId: z.string(),
    name: z.string(),
    /** `expectedHash` is required for `replace` (daemon rule, not a schema limit). */
    mode: z.enum(["add", "replace"]),
    entry: mcpServerEntrySchema,
    expectedHash: z.string().optional(),
    keepSecrets: mcpKeepSecretsSchema.optional(),
  })
  .passthrough();
export type McpServersSaveRequest = z.infer<typeof mcpServersSaveRequestSchema>;

export const mcpServersSaveResponseSchema = z
  .object({
    type: z.literal("mcp_servers_save_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    servers: z.array(mcpServerViewSchema).optional(),
  })
  .passthrough();
export type McpServersSaveResponse = z.infer<typeof mcpServersSaveResponseSchema>;

export const mcpServersPatchRequestSchema = z
  .object({
    type: z.literal("mcp_servers_patch_request"),
    requestId: z.string(),
    name: z.string(),
    expectedHash: z.string(),
    enabled: z.boolean().optional(),
    /** `null` resets exposure to Pi's default (removes the key). */
    exposure: mcpExposureSchema.nullable().optional(),
  })
  .passthrough();
export type McpServersPatchRequest = z.infer<typeof mcpServersPatchRequestSchema>;

export const mcpServersPatchResponseSchema = z
  .object({
    type: z.literal("mcp_servers_patch_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    servers: z.array(mcpServerViewSchema).optional(),
  })
  .passthrough();
export type McpServersPatchResponse = z.infer<typeof mcpServersPatchResponseSchema>;

export const mcpServersRemoveRequestSchema = z
  .object({
    type: z.literal("mcp_servers_remove_request"),
    requestId: z.string(),
    name: z.string(),
    expectedHash: z.string(),
    signOut: z.boolean(),
  })
  .passthrough();
export type McpServersRemoveRequest = z.infer<typeof mcpServersRemoveRequestSchema>;

export const mcpServersRemoveResponseSchema = z
  .object({
    type: z.literal("mcp_servers_remove_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    servers: z.array(mcpServerViewSchema).optional(),
  })
  .passthrough();
export type McpServersRemoveResponse = z.infer<typeof mcpServersRemoveResponseSchema>;

export const mcpServersImportRequestSchema = z
  .object({
    type: z.literal("mcp_servers_import_request"),
    requestId: z.string(),
    /** Every name and entry is validated here so a refusal names all bad servers (see mcpImportIssuesReason). */
    servers: z.record(mcpServerNameSchema, mcpServerEntrySchema),
    /** name → expected entry hash for every existing row the user opted to replace. */
    replace: z.record(z.string(), z.string()),
  })
  .passthrough();
export type McpServersImportRequest = z.infer<typeof mcpServersImportRequestSchema>;

export const mcpServersImportResponseSchema = z
  .object({
    type: z.literal("mcp_servers_import_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    servers: z.array(mcpServerViewSchema).optional(),
  })
  .passthrough();
export type McpServersImportResponse = z.infer<typeof mcpServersImportResponseSchema>;

export const mcpServersSetOptionsRequestSchema = z
  .object({
    type: z.literal("mcp_servers_set_options_request"),
    requestId: z.string(),
    /** `null` removes the `autoEnableCodemode` key. */
    autoEnableCodemode: z.boolean().nullable(),
  })
  .passthrough();
export type McpServersSetOptionsRequest = z.infer<typeof mcpServersSetOptionsRequestSchema>;

export const mcpServersSetOptionsResponseSchema = z
  .object({
    type: z.literal("mcp_servers_set_options_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    autoEnableCodemode: z.boolean().optional(),
  })
  .passthrough();
export type McpServersSetOptionsResponse = z.infer<typeof mcpServersSetOptionsResponseSchema>;

export const mcpServersSignOutRequestSchema = z
  .object({
    type: z.literal("mcp_servers_sign_out_request"),
    requestId: z.string(),
    name: z.string(),
  })
  .passthrough();
export type McpServersSignOutRequest = z.infer<typeof mcpServersSignOutRequestSchema>;

export const mcpServersSignOutResponseSchema = z
  .object({
    type: z.literal("mcp_servers_sign_out_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
  })
  .passthrough();
export type McpServersSignOutResponse = z.infer<typeof mcpServersSignOutResponseSchema>;

export const mcpServersStatusRequestSchema = z
  .object({
    type: z.literal("mcp_servers_status_request"),
    requestId: z.string(),
    refresh: z.boolean().optional(),
  })
  .passthrough();
export type McpServersStatusRequest = z.infer<typeof mcpServersStatusRequestSchema>;

export const mcpServersStatusResponseSchema = z
  .object({
    type: z.literal("mcp_servers_status_response"),
    requestId: z.string(),
    ok: z.boolean(),
    error: z.string().optional(),
    message: z.string().optional(),
    status: mcpStatusSnapshotSchema.optional(),
  })
  .passthrough();
export type McpServersStatusResponse = z.infer<typeof mcpServersStatusResponseSchema>;

/**
 * Broadcast to every session, no subscribe RPC, no `requestId`. `reason` is an open string
 * (`mutation` documented) so a future reason stays append-only (same idiom as `skills_changed`).
 */
export const mcpServersChangedSchema = z
  .object({
    type: z.literal("mcp_servers_changed"),
    reason: z.string(),
  })
  .passthrough();
export type McpServersChanged = z.infer<typeof mcpServersChangedSchema>;

/** Broadcast to every session when a status run finishes (any outcome); no `requestId`. */
export const mcpServersStatusUpdateSchema = z
  .object({
    type: z.literal("mcp_servers_status_update"),
    status: mcpStatusSnapshotSchema,
  })
  .passthrough();
export type McpServersStatusUpdate = z.infer<typeof mcpServersStatusUpdateSchema>;

// ===========================================================================
// Extension UI (features/extension-ui-rpc.md) — additive, new in sprint-066
// ===========================================================================

/**
 * A pending extension-UI dialog awaiting a client answer (list/reconnect-catch-up shape). Method
 * semantics (which fields `payload` carries, how to render it) are entirely Pi's business — the
 * daemon never interprets `payload`, only correlates and forwards it.
 */
export const agentUiPendingRequestSchema = z
  .object({
    requestId: z.string(),
    agentId: z.string(),
    method: z.string(),
    expectsResponse: z.boolean(),
    payload: z.record(z.unknown()),
    surfaceKey: z.string().optional(),
    timeoutMs: z.number().optional(),
    createdAt: wireTimestampSchema,
  })
  .passthrough();
export type AgentUiPendingRequest = z.infer<typeof agentUiPendingRequestSchema>;

/**
 * A retained, last-value-wins extension-UI surface (status line, widget, title). Deleted (not
 * listed) once its owning method sends a clearing update — see `agent_ui_request.removed`.
 */
export const agentUiSurfaceSchema = z
  .object({
    agentId: z.string(),
    method: z.string(),
    surfaceKey: z.string(),
    payload: z.record(z.unknown()),
    updatedAt: wireTimestampSchema,
  })
  .passthrough();
export type AgentUiSurface = z.infer<typeof agentUiSurfaceSchema>;

/**
 * Agent-scoped broadcast to every client — one per provider UI event, exactly like
 * `agentPermissionRequestSchema`, not the `sessionMessageBaseSchema` passthrough family (this is a
 * per-agent broadcast, not a per-session subscription push). `requestId` is daemon-minted, never the
 * provider's own id. `removed: true` marks a surface-clearing update (no `payload` fields to render).
 */
export const agentUiRequestSchema = z
  .object({
    type: z.literal("agent_ui_request"),
    requestId: z.string(),
    agentId: z.string(),
    method: z.string(),
    expectsResponse: z.boolean(),
    payload: z.record(z.unknown()),
    surfaceKey: z.string().optional(),
    removed: z.boolean().optional(),
    timeoutMs: z.number().optional(),
    createdAt: wireTimestampSchema,
  })
  .passthrough();
export type AgentUiRequest = z.infer<typeof agentUiRequestSchema>;

/**
 * Broadcast that lets every client dismiss a dialog once it is no longer answerable. `reason` is
 * deliberately an open string (`answered` | `cancelled` | `timeout` | `aborted` documented, not
 * enumerated) so the daemon can extend its taxonomy without narrowing the wire for older clients.
 */
export const agentUiResolvedSchema = z
  .object({
    type: z.literal("agent_ui_resolved"),
    requestId: z.string(),
    agentId: z.string(),
    reason: z.string(),
  })
  .passthrough();
export type AgentUiResolved = z.infer<typeof agentUiResolvedSchema>;

/**
 * The answer body forwarded to the provider. Deliberately permissive (every field optional,
 * `.passthrough()`): method → response-shape validation is Pi's business, and a strict union keyed
 * on `method` would reject a shape a future Pi UI method introduces, blocking that extension forever
 * on a response the daemon refused to forward.
 */
export const agentUiResponseSchema = z
  .object({
    value: z.string().optional(),
    confirmed: z.boolean().optional(),
    cancelled: z.boolean().optional(),
  })
  .passthrough();
export type AgentUiResponse = z.infer<typeof agentUiResponseSchema>;

export const agentUiRespondRequestSchema = z
  .object({
    type: z.literal("agent_ui_respond_request"),
    requestId: z.string(),
    uiRequestId: z.string(),
    response: agentUiResponseSchema,
  })
  .passthrough();
export type AgentUiRespondRequest = z.infer<typeof agentUiRespondRequestSchema>;

/** `error` is an open string (`not_found` | `unsupported` documented, not enumerated). */
export const agentUiRespondResponseSchema = z
  .object({
    type: z.literal("agent_ui_respond_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentUiRespondResponse = z.infer<typeof agentUiRespondResponseSchema>;

/** Reconnect catch-up: list current pending dialogs + retained surfaces, all agents or one. */
export const agentUiListRequestSchema = z
  .object({
    type: z.literal("agent_ui_list_request"),
    requestId: z.string(),
    agentId: z.string().optional(),
  })
  .passthrough();
export type AgentUiListRequest = z.infer<typeof agentUiListRequestSchema>;

export const agentUiListResponseSchema = z
  .object({
    type: z.literal("agent_ui_list_response"),
    requestId: z.string(),
    payload: z
      .object({
        ok: z.boolean(),
        pending: z.array(agentUiPendingRequestSchema),
        surfaces: z.array(agentUiSurfaceSchema),
        error: z.string().optional(),
      })
      .passthrough(),
  })
  .passthrough();
export type AgentUiListResponse = z.infer<typeof agentUiListResponseSchema>;

// ===========================================================================
// Agent todos (swe/features/agent-todos.md § Wire family) — sprint-079
// ===========================================================================

/** `deleted` is never sent: the daemon drops the extension's tombstones. */
export const agentTodoStatusSchema = z.enum(["pending", "in_progress", "completed"]);
export type AgentTodoStatus = z.infer<typeof agentTodoStatusSchema>;

/**
 * Hard limits the **daemon** applies before sending (truncating over-long text with `…`, never
 * rejecting). The schemas below deliberately do not enforce them: a newer daemon may raise a cap
 * and an older client must still parse the result. Clients read `AGENT_TODOS_MAX_TASKS` for the
 * "showing the first N" hint.
 */
export const AGENT_TODOS_MAX_TASKS = 200;
export const AGENT_TODO_MAX_SUBJECT_CHARS = 500;
export const AGENT_TODO_MAX_ACTIVE_FORM_CHARS = 500;
export const AGENT_TODO_MAX_OWNER_CHARS = 100;
export const AGENT_TODO_MAX_DESCRIPTION_CHARS = 4000;
export const AGENT_TODO_MAX_BLOCKED_BY = 50;

export const agentTodoSchema = z
  .object({
    /** Safe integer, unique within a snapshot (not enforced: a duplicate renders, never rejects). */
    id: z.number().int(),
    subject: z.string(),
    status: agentTodoStatusSchema,
    activeForm: z.string().optional(),
    description: z.string().optional(),
    owner: z.string().optional(),
    /** Ids this task waits on; may name an id absent from the snapshot. */
    blockedBy: z.array(z.number().int()).optional(),
  })
  .passthrough();
export type AgentTodo = z.infer<typeof agentTodoSchema>;

/**
 * One agent's whole todo list, last-value-wins. `seq` is strictly increasing per agent within one
 * daemon process lifetime and restarts at 1 after a daemon restart, so a client resets its
 * per-agent seq on reconnect and refetches. Empty `tasks` means "no list" (panel hidden).
 */
export const agentTodosSnapshotSchema = z
  .object({
    agentId: z.string(),
    seq: z.number(),
    tasks: z.array(agentTodoSchema),
    /** True when the task cap dropped tasks. */
    truncated: z.boolean().optional(),
  })
  .passthrough();
export type AgentTodosSnapshot = z.infer<typeof agentTodosSnapshotSchema>;

/** Works for live agents and process-less records. */
export const agentTodosListRequestSchema = z
  .object({
    type: z.literal("agent_todos_list_request"),
    requestId: z.string(),
    agentId: z.string(),
  })
  .passthrough();
export type AgentTodosListRequest = z.infer<typeof agentTodosListRequestSchema>;

/**
 * Success carries `snapshot` (and no `ok`); a refusal carries `ok: false` and an open-string
 * `error` (`not_found` documented, not enumerated). A failure to read the session never reaches
 * here as an error: the daemon answers an empty snapshot instead.
 */
export const agentTodosListResponseSchema = z
  .object({
    type: z.literal("agent_todos_list_response"),
    requestId: z.string(),
    snapshot: agentTodosSnapshotSchema.optional(),
    ok: z.boolean().optional(),
    error: z.string().optional(),
  })
  .passthrough();
export type AgentTodosListResponse = z.infer<typeof agentTodosListResponseSchema>;

/** Broadcast to every active session, no subscribe RPC (same shape as `skills_changed`). */
export const agentTodosUpdateSchema = z
  .object({
    type: z.literal("agent_todos_update"),
    snapshot: agentTodosSnapshotSchema,
  })
  .passthrough();
export type AgentTodosUpdate = z.infer<typeof agentTodosUpdateSchema>;

// ===========================================================================
// File transfer completion (sprint-096, features/desktop-client-protocol-followups.md § 2)
// ===========================================================================
// The `file_*` request/response RPCs and the binary frames carry no schemas of their own; this push
// does because its two consumers (the SDK's `upload()` and external clients) both branch on `ok`.
// Sent only to the session whose `file_upload_request` carried `ack: true`.

/**
 * Sent once to the uploading session after the target file was closed (`ok: true`) or the upload
 * failed (`ok: false`, `error`). A partial file is left on disk after a failure.
 */
export const fileUploadCompleteSchema = z
  .object({
    type: z.literal("file_upload_complete"),
    transferId: z.string(),
    stream: z.number().int().nonnegative(),
    ok: z.boolean(),
    bytesWritten: z.number().int().nonnegative(),
    error: z.string().optional(),
  })
  .passthrough();
export type FileUploadComplete = z.infer<typeof fileUploadCompleteSchema>;

// ===========================================================================
// RPC error
// ===========================================================================

export const rpcErrorSchema = z.object({
  type: z.literal("rpc_error"),
  requestId: z.string(),
  code: z.string().optional(),
  message: z.string().optional(),
  error: z.string().optional(),
});
export type RpcError = z.infer<typeof rpcErrorSchema>;

// ===========================================================================
// Session message union (agent / timeline / permission core)
// ===========================================================================

/** Explicit tuple type: emitting the inferred tuple of Zod schemas exceeds TS's limit (TS7056). */
type SessionMessageUnionOptions = readonly [
  typeof createAgentRequestSchema,
  typeof createAgentResponseSchema,
  typeof sendAgentPromptRequestSchema,
  typeof agentPromptResponseSchema,
  typeof agentUpdateSchema,
  typeof agentStatusMessageSchema,
  typeof agentListSchema,
  typeof agentDeletedSchema,
  typeof agentArchivedSchema,
  typeof agentStreamSchema,
  typeof fetchAgentTimelineRequestSchema,
  typeof fetchAgentTimelineResponseSchema,
  typeof agentStreamSubscribeRequestSchema,
  typeof agentStreamUnsubscribeRequestSchema,
  typeof agentStreamUnsubscribeResponseSchema,
  typeof agentPermissionRequestSchema,
  typeof agentPermissionResolvedSchema,
  typeof respondToPermissionRequestSchema,
  typeof respondToPermissionResponseSchema,
  typeof agentRewindRequestSchema,
  typeof agentRewindResponseSchema,
  typeof agentSessionStatsRequestSchema,
  typeof agentSessionStatsResponseSchema,
  typeof agentCompactRequestSchema,
  typeof agentCompactResponseSchema,
  typeof agentShakeRequestSchema,
  typeof agentShakeResponseSchema,
  typeof agentNewSessionRequestSchema,
  typeof agentNewSessionResponseSchema,
  typeof agentSwitchSessionRequestSchema,
  typeof agentSwitchSessionResponseSchema,
  typeof agentForkRequestSchema,
  typeof agentForkResponseSchema,
  typeof agentForkMessagesRequestSchema,
  typeof agentForkMessagesResponseSchema,
  typeof agentCloneRequestSchema,
  typeof agentCloneResponseSchema,
  typeof agentSetSessionNameRequestSchema,
  typeof agentSetSessionNameResponseSchema,
  typeof agentExportHtmlRequestSchema,
  typeof agentExportHtmlResponseSchema,
  typeof agentSetModelRequestSchema,
  typeof agentSetModelResponseSchema,
  typeof agentCycleModelRequestSchema,
  typeof agentCycleModelResponseSchema,
  typeof agentSetThinkingRequestSchema,
  typeof agentSetThinkingResponseSchema,
  typeof agentThinkingLevelsRequestSchema,
  typeof agentThinkingLevelsResponseSchema,
  typeof agentLastAssistantTextRequestSchema,
  typeof agentLastAssistantTextResponseSchema,
  typeof steerAgentRequestSchema,
  typeof steerAgentResponseSchema,
  typeof steerRetractRequestSchema,
  typeof steerRetractResponseSchema,
  typeof steerForceRequestSchema,
  typeof steerForceResponseSchema,
  typeof followUpAgentRequestSchema,
  typeof followUpAgentResponseSchema,
  typeof agentListCommandsRequestSchema,
  typeof agentListCommandsResponseSchema,
  typeof extensionPacksListRequestSchema,
  typeof extensionPacksListResponseSchema,
  typeof extensionPacksSetRequestSchema,
  typeof extensionPacksSetResponseSchema,
  typeof extensionsUpdateRequestSchema,
  typeof extensionsUpdateResponseSchema,
  typeof providerAuthListRequestSchema,
  typeof providerAuthListResponseSchema,
  typeof providerAuthLoginRequestSchema,
  typeof providerAuthLoginResponseSchema,
  typeof providerAuthRespondRequestSchema,
  typeof providerAuthRespondResponseSchema,
  typeof providerAuthCancelRequestSchema,
  typeof providerAuthCancelResponseSchema,
  typeof providerAuthLogoutRequestSchema,
  typeof providerAuthLogoutResponseSchema,
  typeof providerCustomSaveRequestSchema,
  typeof providerCustomSaveResponseSchema,
  typeof providerCustomRemoveRequestSchema,
  typeof providerCustomRemoveResponseSchema,
  typeof viewerSettingsGetRequestSchema,
  typeof viewerSettingsGetResponseSchema,
  typeof viewerSettingsSetRequestSchema,
  typeof viewerSettingsSetResponseSchema,
  typeof viewerSettingsUpdateSchema,
  typeof contextSettingsRequestSchema,
  typeof contextSettingsResponseSchema,
  typeof contextSettingsSetRequestSchema,
  typeof contextSettingsUpdateSchema,
  typeof daemonStatusRequestSchema,
  typeof daemonStatusResponseSchema,
  typeof daemonStatusSubscribeRequestSchema,
  typeof daemonStatusSubscribeResponseSchema,
  typeof daemonStatusUnsubscribeRequestSchema,
  typeof daemonStatusUnsubscribeResponseSchema,
  typeof daemonStatusUpdateSchema,
  typeof daemonLogsSubscribeRequestSchema,
  typeof daemonLogsSubscribeResponseSchema,
  typeof daemonLogsUnsubscribeRequestSchema,
  typeof daemonLogsUnsubscribeResponseSchema,
  typeof daemonLogLinesSchema,
  typeof daemonUpdateStatusRequestSchema,
  typeof daemonUpdateStatusResponseSchema,
  typeof daemonUpdateCheckRequestSchema,
  typeof daemonUpdateCheckResponseSchema,
  typeof daemonUpdateApplyRequestSchema,
  typeof daemonUpdateApplyResponseSchema,
  typeof daemonUpdateSetAutoCheckRequestSchema,
  typeof daemonUpdateSetAutoCheckResponseSchema,
  typeof daemonUpdateStatusPushSchema,
  typeof skillsListRequestSchema,
  typeof skillsListResponseSchema,
  typeof skillsSetEnabledRequestSchema,
  typeof skillsSetEnabledResponseSchema,
  typeof skillsSetCategoriesRequestSchema,
  typeof skillsSetCategoriesResponseSchema,
  typeof skillsChangedSchema,
  typeof extensionPacksChangedSchema,
  typeof skillsRemoveRequestSchema,
  typeof skillsRemoveResponseSchema,
  typeof skillsUpdateAllRequestSchema,
  typeof skillsUpdateAllResponseSchema,
  typeof skillsPreviewRequestSchema,
  typeof skillsPreviewResponseSchema,
  typeof skillsInstallRequestSchema,
  typeof skillsInstallResponseSchema,
  typeof piPackagesListRequestSchema,
  typeof piPackagesListResponseSchema,
  typeof piPackagesInstallRequestSchema,
  typeof piPackagesInstallResponseSchema,
  typeof piPackagesRemoveRequestSchema,
  typeof piPackagesRemoveResponseSchema,
  typeof piPackagesSetEnabledRequestSchema,
  typeof piPackagesSetEnabledResponseSchema,
  typeof mcpServersListRequestSchema,
  typeof mcpServersListResponseSchema,
  typeof mcpServersSaveRequestSchema,
  typeof mcpServersSaveResponseSchema,
  typeof mcpServersPatchRequestSchema,
  typeof mcpServersPatchResponseSchema,
  typeof mcpServersRemoveRequestSchema,
  typeof mcpServersRemoveResponseSchema,
  typeof mcpServersImportRequestSchema,
  typeof mcpServersImportResponseSchema,
  typeof mcpServersSetOptionsRequestSchema,
  typeof mcpServersSetOptionsResponseSchema,
  typeof mcpServersSignOutRequestSchema,
  typeof mcpServersSignOutResponseSchema,
  typeof mcpServersStatusRequestSchema,
  typeof mcpServersStatusResponseSchema,
  typeof mcpServersChangedSchema,
  typeof mcpServersStatusUpdateSchema,
  typeof agentUiRequestSchema,
  typeof agentUiResolvedSchema,
  typeof agentUiRespondRequestSchema,
  typeof agentUiRespondResponseSchema,
  typeof agentUiListRequestSchema,
  typeof agentUiListResponseSchema,
  typeof agentTodosListRequestSchema,
  typeof agentTodosListResponseSchema,
  typeof agentTodosUpdateSchema,
  typeof fileUploadCompleteSchema,
  typeof rpcErrorSchema,
];

const sessionMessageUnionOptions: SessionMessageUnionOptions = [
  createAgentRequestSchema,
  createAgentResponseSchema,
  sendAgentPromptRequestSchema,
  agentPromptResponseSchema,
  agentUpdateSchema,
  agentStatusMessageSchema,
  agentListSchema,
  agentDeletedSchema,
  agentArchivedSchema,
  agentStreamSchema,
  fetchAgentTimelineRequestSchema,
  fetchAgentTimelineResponseSchema,
  agentStreamSubscribeRequestSchema,
  agentStreamUnsubscribeRequestSchema,
  agentStreamUnsubscribeResponseSchema,
  agentPermissionRequestSchema,
  agentPermissionResolvedSchema,
  respondToPermissionRequestSchema,
  respondToPermissionResponseSchema,
  agentRewindRequestSchema,
  agentRewindResponseSchema,
  agentSessionStatsRequestSchema,
  agentSessionStatsResponseSchema,
  agentCompactRequestSchema,
  agentCompactResponseSchema,
  agentShakeRequestSchema,
  agentShakeResponseSchema,
  agentNewSessionRequestSchema,
  agentNewSessionResponseSchema,
  agentSwitchSessionRequestSchema,
  agentSwitchSessionResponseSchema,
  agentForkRequestSchema,
  agentForkResponseSchema,
  agentForkMessagesRequestSchema,
  agentForkMessagesResponseSchema,
  agentCloneRequestSchema,
  agentCloneResponseSchema,
  agentSetSessionNameRequestSchema,
  agentSetSessionNameResponseSchema,
  agentExportHtmlRequestSchema,
  agentExportHtmlResponseSchema,
  agentSetModelRequestSchema,
  agentSetModelResponseSchema,
  agentCycleModelRequestSchema,
  agentCycleModelResponseSchema,
  agentSetThinkingRequestSchema,
  agentSetThinkingResponseSchema,
  agentThinkingLevelsRequestSchema,
  agentThinkingLevelsResponseSchema,
  agentLastAssistantTextRequestSchema,
  agentLastAssistantTextResponseSchema,
  steerAgentRequestSchema,
  steerAgentResponseSchema,
  steerRetractRequestSchema,
  steerRetractResponseSchema,
  steerForceRequestSchema,
  steerForceResponseSchema,
  followUpAgentRequestSchema,
  followUpAgentResponseSchema,
  agentListCommandsRequestSchema,
  agentListCommandsResponseSchema,
  extensionPacksListRequestSchema,
  extensionPacksListResponseSchema,
  extensionPacksSetRequestSchema,
  extensionPacksSetResponseSchema,
  extensionsUpdateRequestSchema,
  extensionsUpdateResponseSchema,
  providerAuthListRequestSchema,
  providerAuthListResponseSchema,
  providerAuthLoginRequestSchema,
  providerAuthLoginResponseSchema,
  providerAuthRespondRequestSchema,
  providerAuthRespondResponseSchema,
  providerAuthCancelRequestSchema,
  providerAuthCancelResponseSchema,
  providerAuthLogoutRequestSchema,
  providerAuthLogoutResponseSchema,
  providerCustomSaveRequestSchema,
  providerCustomSaveResponseSchema,
  providerCustomRemoveRequestSchema,
  providerCustomRemoveResponseSchema,
  viewerSettingsGetRequestSchema,
  viewerSettingsGetResponseSchema,
  viewerSettingsSetRequestSchema,
  viewerSettingsSetResponseSchema,
  viewerSettingsUpdateSchema,
  contextSettingsRequestSchema,
  contextSettingsResponseSchema,
  contextSettingsSetRequestSchema,
  contextSettingsUpdateSchema,
  daemonStatusRequestSchema,
  daemonStatusResponseSchema,
  daemonStatusSubscribeRequestSchema,
  daemonStatusSubscribeResponseSchema,
  daemonStatusUnsubscribeRequestSchema,
  daemonStatusUnsubscribeResponseSchema,
  daemonStatusUpdateSchema,
  daemonLogsSubscribeRequestSchema,
  daemonLogsSubscribeResponseSchema,
  daemonLogsUnsubscribeRequestSchema,
  daemonLogsUnsubscribeResponseSchema,
  daemonLogLinesSchema,
  daemonUpdateStatusRequestSchema,
  daemonUpdateStatusResponseSchema,
  daemonUpdateCheckRequestSchema,
  daemonUpdateCheckResponseSchema,
  daemonUpdateApplyRequestSchema,
  daemonUpdateApplyResponseSchema,
  daemonUpdateSetAutoCheckRequestSchema,
  daemonUpdateSetAutoCheckResponseSchema,
  daemonUpdateStatusPushSchema,
  skillsListRequestSchema,
  skillsListResponseSchema,
  skillsSetEnabledRequestSchema,
  skillsSetEnabledResponseSchema,
  skillsSetCategoriesRequestSchema,
  skillsSetCategoriesResponseSchema,
  skillsChangedSchema,
  extensionPacksChangedSchema,
  skillsRemoveRequestSchema,
  skillsRemoveResponseSchema,
  skillsUpdateAllRequestSchema,
  skillsUpdateAllResponseSchema,
  skillsPreviewRequestSchema,
  skillsPreviewResponseSchema,
  skillsInstallRequestSchema,
  skillsInstallResponseSchema,
  piPackagesListRequestSchema,
  piPackagesListResponseSchema,
  piPackagesInstallRequestSchema,
  piPackagesInstallResponseSchema,
  piPackagesRemoveRequestSchema,
  piPackagesRemoveResponseSchema,
  piPackagesSetEnabledRequestSchema,
  piPackagesSetEnabledResponseSchema,
  mcpServersListRequestSchema,
  mcpServersListResponseSchema,
  mcpServersSaveRequestSchema,
  mcpServersSaveResponseSchema,
  mcpServersPatchRequestSchema,
  mcpServersPatchResponseSchema,
  mcpServersRemoveRequestSchema,
  mcpServersRemoveResponseSchema,
  mcpServersImportRequestSchema,
  mcpServersImportResponseSchema,
  mcpServersSetOptionsRequestSchema,
  mcpServersSetOptionsResponseSchema,
  mcpServersSignOutRequestSchema,
  mcpServersSignOutResponseSchema,
  mcpServersStatusRequestSchema,
  mcpServersStatusResponseSchema,
  mcpServersChangedSchema,
  mcpServersStatusUpdateSchema,
  agentUiRequestSchema,
  agentUiResolvedSchema,
  agentUiRespondRequestSchema,
  agentUiRespondResponseSchema,
  agentUiListRequestSchema,
  agentUiListResponseSchema,
  agentTodosListRequestSchema,
  agentTodosListResponseSchema,
  agentTodosUpdateSchema,
  fileUploadCompleteSchema,
  rpcErrorSchema,
];

type SessionMessageUnionSchema = z.ZodDiscriminatedUnion<"type", typeof sessionMessageUnionOptions>;
/**
 * The discriminated union of the session messages defined so far, except
 * `agent_stream_subscribe_response`: its three answers share one `type` and a discriminated union
 * accepts only plain objects, so `sessionMessageSchema` adds them beside this union. Later feature
 * sprints extend this union with workspace/git/terminal families.
 */
export const sessionMessageUnionSchema: SessionMessageUnionSchema = z.discriminatedUnion(
  "type",
  sessionMessageUnionOptions,
);

type SessionMessageSchema = z.ZodUnion<
  [SessionMessageUnionSchema, typeof agentStreamSubscribeResponseSchema]
>;
/** Every session message: the discriminated union plus the three `agent_stream_subscribe_response` answers. */
export const sessionMessageSchema: SessionMessageSchema = z.union([
  sessionMessageUnionSchema,
  agentStreamSubscribeResponseSchema,
]);
export type SessionMessage = z.infer<typeof sessionMessageSchema>;

/**
 * Structural fallback for any session message (carries a `type` discriminant). Unknown/future
 * session types still parse here (append-only / "ignore unknown type per handler policy"), so the
 * envelope accepts them and handlers validate per-family with the specific schema above.
 */
export const sessionMessageBaseSchema = z.object({ type: z.string() }).passthrough();
export type SessionMessageBase = z.infer<typeof sessionMessageBaseSchema>;

// ===========================================================================
// Session envelope + top-level union
// ===========================================================================

/**
 * Envelope wrapping the rich session message union. Known message types validate strictly against
 * `sessionMessageSchema`; unknown/future types fall back to the structural base so an older client
 * still parses newer messages. The explicit types keep the emitted declarations referring to
 * `sessionMessageSchema` instead of expanding it, which exceeds what TypeScript serializes (TS7056).
 */
type SessionEnvelopeSchema = z.ZodObject<{
  type: z.ZodLiteral<"session">;
  message: z.ZodUnion<[typeof sessionMessageSchema, typeof sessionMessageBaseSchema]>;
}>;
export const sessionEnvelopeSchema: SessionEnvelopeSchema = z.object({
  type: z.literal("session"),
  message: z.union([sessionMessageSchema, sessionMessageBaseSchema]),
});
export type SessionEnvelope = z.infer<typeof sessionEnvelopeSchema>;

/** Discriminated union of all top-level envelopes, keyed by `type`. */
export const topLevelEnvelopeSchema: z.ZodDiscriminatedUnion<
  "type",
  [
    typeof helloSchema,
    typeof statusSchema,
    typeof pingSchema,
    typeof pongSchema,
    SessionEnvelopeSchema,
  ]
> = z.discriminatedUnion("type", [
  helloSchema,
  statusSchema,
  pingSchema,
  pongSchema,
  sessionEnvelopeSchema,
]);
export type TopLevelEnvelope = z.infer<typeof topLevelEnvelopeSchema>;
