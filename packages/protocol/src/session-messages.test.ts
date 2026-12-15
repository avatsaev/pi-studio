import { describe, expect, it } from "vitest";
import { z } from "zod";

import { SERVER_FEATURES } from "./client-capabilities.js";
import {
  AGENT_TODO_MAX_SUBJECT_CHARS,
  AGENT_TODOS_MAX_TASKS,
  agentPromptResponseSchema,
  type AgentPromptResponse,
  agentCloneResponseSchema,
  agentCompactRequestSchema,
  agentCompactResponseSchema,
  agentCycleModelResponseSchema,
  daemonLogLinesSchema,
  daemonLogsSubscribeRequestSchema,
  daemonLogsSubscribeResponseSchema,
  daemonLogsUnsubscribeRequestSchema,
  daemonLogsUnsubscribeResponseSchema,
  daemonStatusRequestSchema,
  daemonStatusResponseSchema,
  daemonStatusSchema,
  daemonStatusSubscribeRequestSchema,
  daemonStatusSubscribeResponseSchema,
  daemonStatusUnsubscribeRequestSchema,
  daemonStatusUnsubscribeResponseSchema,
  daemonStatusUpdateSchema,
  agentExportHtmlRequestSchema,
  agentExportHtmlResponseSchema,
  agentForkMessagesResponseSchema,
  agentForkRequestSchema,
  agentForkResponseSchema,
  agentLastAssistantTextResponseSchema,
  agentListCommandsRequestSchema,
  agentListCommandsResponseSchema,
  agentNewSessionResponseSchema,
  agentSessionStatsRequestSchema,
  agentSessionStatsResponseSchema,
  agentSetModelRequestSchema,
  agentSetSessionNameRequestSchema,
  agentSetThinkingRequestSchema,
  agentSetThinkingResponseSchema,
  agentShakeRequestSchema,
  agentShakeResponseSchema,
  agentThinkingLevelsRequestSchema,
  agentThinkingLevelsResponseSchema,
  agentStatusMessageSchema,
  agentStreamEventSchema,
  agentSwitchSessionRequestSchema,
  agentTodosListRequestSchema,
  agentTodosListResponseSchema,
  agentTodosSnapshotSchema,
  agentTodosUpdateSchema,
  agentUiListRequestSchema,
  agentUiListResponseSchema,
  agentUiPendingRequestSchema,
  agentUiRequestSchema,
  agentUiResolvedSchema,
  agentUiRespondRequestSchema,
  agentUiRespondResponseSchema,
  agentUiResponseSchema,
  agentUiSurfaceSchema,
  createAgentRequestSchema,
  extensionPacksListRequestSchema,
  extensionPacksListResponseSchema,
  extensionPacksSetRequestSchema,
  extensionPacksSetResponseSchema,
  fetchAgentTimelineResponseSchema,
  providerAuthCancelRequestSchema,
  providerAuthCancelResponseSchema,
  providerAuthInfoSchema,
  providerAuthListRequestSchema,
  providerAuthListResponseSchema,
  providerAuthLoginRequestSchema,
  providerAuthLoginResponseSchema,
  providerAuthLogoutRequestSchema,
  providerAuthLogoutResponseSchema,
  providerAuthRespondRequestSchema,
  providerAuthRespondResponseSchema,
  respondToPermissionRequestSchema,
  respondToPermissionResponseSchema,
  piPackageInfoSchema,
  rpcErrorSchema,
  rpcName,
  sessionEnvelopeSchema,
  sendAgentPromptRequestSchema,
  sessionMessageSchema,
  skillInfoSchema,
  itemResultSchema,
  previewSkillSchema,
  skillsChangedSchema,
  skillsInstallRequestSchema,
  skillsInstallResponseSchema,
  skillsListRequestSchema,
  skillsListResponseSchema,
  skillsPreviewRequestSchema,
  skillsPreviewResponseSchema,
  skillsRemoveRequestSchema,
  skillsRemoveResponseSchema,
  skillsSetCategoriesRequestSchema,
  skillsSetEnabledRequestSchema,
  skillsSetEnabledResponseSchema,
  skillsUpdateAllRequestSchema,
  skillsUpdateAllResponseSchema,
  toolCallDetailSchema,
  viewerSettingsEntrySchema,
  viewerSettingsGetRequestSchema,
  viewerSettingsGetResponseSchema,
  viewerSettingsPatchEntrySchema,
  viewerSettingsSchema,
  viewerSettingsSetRequestSchema,
  viewerSettingsSetResponseSchema,
  viewerSettingsUpdateSchema,
  contextCompactionSettingsSchema,
  contextSettingsSetRequestSchema,
  contextSettingsUpdateSchema,
} from "./messages.js";

describe("send_agent_prompt and its answer", () => {
  it("parses a valid request and answer through the session union", () => {
    const request = sessionMessageSchema.safeParse({
      type: "send_agent_prompt",
      requestId: "r1",
      agentId: "a1",
      prompt: "hi",
    });
    expect(request.success).toBe(true);
    const answer = sessionMessageSchema.safeParse({
      type: "agent_prompt_response",
      requestId: "r1",
      payload: { agentId: "a1" },
    });
    expect(answer.success).toBe(true);
  });

  it("rejects a send without agentId or prompt", () => {
    expect(
      sendAgentPromptRequestSchema.safeParse({
        type: "send_agent_prompt",
        requestId: "r",
        prompt: "x",
      }).success,
    ).toBe(false);
    expect(
      sendAgentPromptRequestSchema.safeParse({
        type: "send_agent_prompt",
        requestId: "r",
        agentId: "a",
      }).success,
    ).toBe(false);
  });

  it("tolerates a stray status on the answer but does not type it", () => {
    const parsed = agentPromptResponseSchema.safeParse({
      type: "agent_prompt_response",
      requestId: "r1",
      payload: { agentId: "a1" },
      status: "idle",
    });
    expect(parsed.success).toBe(true);
    const typed: AgentPromptResponse = {
      type: "agent_prompt_response",
      requestId: "r1",
      payload: { agentId: "a1" },
    };
    expect("status" in typed).toBe(false);
  });
});

describe("create_agent_request", () => {
  const fullConfig = {
    provider: "pi",
    cwd: "/work/repo",
    model: "claude",
    thinkingOptionId: "medium",
    featureValues: { webSearch: true },
    title: "My agent",
    approvalPolicy: "ask",
    sandboxMode: "workspace-write",
    networkAccess: false,
    webSearch: true,
    extra: { pi: { foo: 1 } },
    systemPrompt: "be nice",
  };

  it("validates a full AgentSessionConfig", () => {
    const result = createAgentRequestSchema.safeParse({
      type: "create_agent_request",
      requestId: "r1",
      config: fullConfig,
      initialPrompt: "go",
    });
    expect(result.success).toBe(true);
    // labels defaults to {}
    if (result.success) expect(result.data.labels).toEqual({});
  });

  it("rejects a config missing required provider/cwd", () => {
    expect(
      createAgentRequestSchema.safeParse({
        type: "create_agent_request",
        requestId: "r1",
        config: { cwd: "/x" },
      }).success,
    ).toBe(false);
    expect(
      createAgentRequestSchema.safeParse({
        type: "create_agent_request",
        requestId: "r1",
        config: { provider: "pi" },
      }).success,
    ).toBe(false);
  });

  it("rejects bad enum values (agent status)", () => {
    expect(
      agentStatusMessageSchema.safeParse({ type: "agent_status", agentId: "a", status: "idle" })
        .success,
    ).toBe(true);
    expect(
      agentStatusMessageSchema.safeParse({ type: "agent_status", agentId: "a", status: "bogus" })
        .success,
    ).toBe(false);
  });
});

describe("fetch_agent_timeline_response paging fields", () => {
  it("carries all paging fields", () => {
    const result = fetchAgentTimelineResponseSchema.safeParse({
      type: "fetch_agent_timeline_response",
      requestId: "r1",
      timelineId: "t1",
      items: [{ any: "row" }],
      seqStart: 1,
      seqEnd: 10,
      sourceSeqRanges: [{ start: 1, end: 10 }],
      collapsed: false,
      hasNewer: true,
      hasOlder: false,
      startCursor: "c0",
      endCursor: "c10",
    });
    expect(result.success).toBe(true);
  });

  it("rejects when a paging field is missing", () => {
    expect(
      fetchAgentTimelineResponseSchema.safeParse({
        type: "fetch_agent_timeline_response",
        requestId: "r1",
        timelineId: "t1",
        items: [],
        seqStart: 1,
        seqEnd: 10,
        // sourceSeqRanges missing
        collapsed: false,
        hasNewer: false,
        hasOlder: false,
      }).success,
    ).toBe(false);
  });

  it("rejects an answer without timelineId or hasOlder", () => {
    const page = {
      type: "fetch_agent_timeline_response",
      requestId: "r1",
      timelineId: "t1",
      items: [],
      seqStart: 1,
      seqEnd: 10,
      sourceSeqRanges: [],
      collapsed: false,
      hasNewer: false,
      hasOlder: true,
    };
    expect(fetchAgentTimelineResponseSchema.safeParse(page).success).toBe(true);
    const { timelineId: _t, ...noId } = page;
    const { hasOlder: _h, ...noOlder } = page;
    expect(fetchAgentTimelineResponseSchema.safeParse(noId).success).toBe(false);
    expect(fetchAgentTimelineResponseSchema.safeParse(noOlder).success).toBe(false);
  });
});

describe("AgentStreamEvent + ToolCallDetail discrimination", () => {
  it("discriminates stream event kinds", () => {
    for (const kind of [
      "user_message",
      "assistant_message",
      "reasoning",
      "turn_started",
      "turn_completed",
      "turn_canceled",
      "error",
    ]) {
      expect(agentStreamEventSchema.safeParse({ kind }).success).toBe(true);
    }
    expect(agentStreamEventSchema.safeParse({ kind: "not_an_event" }).success).toBe(false);
  });

  it("requires a tool detail for tool_call events", () => {
    expect(
      agentStreamEventSchema.safeParse({
        kind: "tool_call",
        tool: { kind: "shell", command: "ls" },
      }).success,
    ).toBe(true);
    expect(agentStreamEventSchema.safeParse({ kind: "tool_call" }).success).toBe(false);
  });

  it("accepts tool_call with and without the optional partial flag", () => {
    const tool = { kind: "shell", command: "ls", output: "a" };
    for (const partial of [true, false, undefined]) {
      const parsed = agentStreamEventSchema.safeParse({ kind: "tool_call", tool, partial });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data).toMatchObject({ partial });
    }
    expect(
      agentStreamEventSchema.safeParse({ kind: "tool_call", tool, partial: "x" }).success,
    ).toBe(false);
  });

  it("accepts a seq-less agent_stream envelope carrying a partial tool_call", () => {
    const base = {
      type: "agent_stream",
      agentId: "a",
      timestamp: "2026-11-03T00:00:00.000Z",
      event: { kind: "tool_call", tool: { kind: "shell", command: "ls" }, partial: true },
    };
    expect(sessionMessageSchema.safeParse(base).success).toBe(true);
    expect(sessionMessageSchema.safeParse({ ...base, seq: 4 }).success).toBe(true);
  });

  it("discriminates tool-call kinds and rejects unknown ones", () => {
    for (const kind of ["shell", "read", "edit", "write", "search"]) {
      expect(toolCallDetailSchema.safeParse({ kind }).success).toBe(true);
    }
    expect(toolCallDetailSchema.safeParse({ kind: "telepathy" }).success).toBe(false);
  });

  it("accepts an optional output field on every tool-call kind", () => {
    for (const kind of ["shell", "read", "edit", "write", "search"]) {
      expect(toolCallDetailSchema.safeParse({ kind, output: "some result text" }).success).toBe(
        true,
      );
    }
  });
});

describe("dotted RPC naming", () => {
  it("builds dotted RPC names", () => {
    expect(rpcName("checkout", "github", "set_auto_merge", "request")).toBe(
      "checkout.github.set_auto_merge.request",
    );
    expect(rpcName("agent", "permission", "respond", "response")).toBe(
      "agent.permission.respond.response",
    );
  });

  it("correlates a dotted request and its .response by requestId", () => {
    const req = respondToPermissionRequestSchema.parse({
      type: "agent.permission.respond.request",
      requestId: "req-9",
      permissionRequestId: "perm-1",
      response: { decision: "allow" },
    });
    const res = respondToPermissionResponseSchema.parse({
      type: "agent.permission.respond.response",
      requestId: "req-9",
      payload: { resolved: true },
    });
    expect(req.requestId).toBe(res.requestId);
  });
});

describe("rpc_error", () => {
  it("carries requestId", () => {
    expect(rpcErrorSchema.safeParse({ type: "rpc_error", requestId: "r1" }).success).toBe(true);
    expect(rpcErrorSchema.safeParse({ type: "rpc_error" }).success).toBe(false);
  });
});

describe("session message union", () => {
  it("dispatches all defined families and rejects unknown types", () => {
    expect(sessionMessageSchema.safeParse({ type: "agent_deleted", agentId: "a" }).success).toBe(
      true,
    );
    expect(sessionMessageSchema.safeParse({ type: "never_seen" }).success).toBe(false);
  });
});

describe("slash-command operations (sprint-037)", () => {
  it("accepts a full agent_session_stats_response and tolerates unknown extra fields", () => {
    const result = agentSessionStatsResponseSchema.safeParse({
      type: "agent_session_stats_response",
      requestId: "r1",
      payload: {
        sessionId: "s1",
        tokens: { input: 100, output: 50, total: 150 },
        contextUsage: { tokens: 500, contextWindow: 200000, percent: 0.25 },
        fromTheFuture: true,
      },
    });
    expect(result.success).toBe(true);
  });

  it("agent_session_stats_response accepts an optional model (sprint-042)", () => {
    const withModel = agentSessionStatsResponseSchema.safeParse({
      type: "agent_session_stats_response",
      requestId: "r1",
      payload: { model: "claude-opus-4" },
    });
    expect(withModel.success).toBe(true);
    const withoutModel = agentSessionStatsResponseSchema.safeParse({
      type: "agent_session_stats_response",
      requestId: "r1",
      payload: {},
    });
    expect(withoutModel.success).toBe(true);
  });

  it("requires agentId on agent_session_stats_request", () => {
    expect(
      agentSessionStatsRequestSchema.safeParse({
        type: "agent_session_stats_request",
        requestId: "r1",
      }).success,
    ).toBe(false);
  });

  it("accepts optional customInstructions on agent_compact_request", () => {
    expect(
      agentCompactRequestSchema.safeParse({
        type: "agent_compact_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(true);
    expect(
      agentCompactRequestSchema.safeParse({
        type: "agent_compact_request",
        requestId: "r1",
        agentId: "a1",
        customInstructions: "focus on code",
      }).success,
    ).toBe(true);
  });

  it("agent_compact_response carries summary + tokensBefore", () => {
    const result = agentCompactResponseSchema.safeParse({
      type: "agent_compact_response",
      requestId: "r1",
      payload: { summary: "did stuff", firstKeptEntryId: "e1", tokensBefore: 150000 },
    });
    expect(result.success).toBe(true);
  });

  it("agent_compact_response types estimatedTokensAfter", () => {
    const result = agentCompactResponseSchema.parse({
      type: "agent_compact_response",
      requestId: "r1",
      payload: { summary: "s", tokensBefore: 150000, estimatedTokensAfter: 14000 },
    });
    expect(result.payload.estimatedTokensAfter).toBe(14000);
  });

  it("accepts a compaction stream event in each of its four phases", () => {
    for (const phase of ["started", "completed", "failed", "canceled"]) {
      expect(
        agentStreamEventSchema.safeParse({ kind: "compaction", compactionId: "c1", phase }).success,
      ).toBe(true);
    }
    expect(
      agentStreamEventSchema.safeParse({
        kind: "compaction",
        compactionId: "c1",
        phase: "completed",
        reason: "overflow",
        tokensBefore: 168000,
        estimatedTokensAfter: 14000,
        summary: "…",
        willRetry: true,
      }).success,
    ).toBe(true);
  });

  it("accepts a shake compaction event with and without method and regions", () => {
    const base = { kind: "compaction", compactionId: "c1", phase: "completed" };
    expect(agentStreamEventSchema.safeParse(base).success).toBe(true);
    const shake = agentStreamEventSchema.parse({
      ...base,
      method: "shake",
      regions: 12,
      tokensBefore: 84000,
      estimatedTokensAfter: 31000,
    });
    expect(shake).toMatchObject({ method: "shake", regions: 12 });
    expect(agentStreamEventSchema.parse({ ...base, method: "summary" })).toMatchObject({
      method: "summary",
    });
    expect(agentStreamEventSchema.safeParse({ ...base, method: "trim" }).success).toBe(false);
    expect(agentStreamEventSchema.safeParse({ ...base, regions: "12" }).success).toBe(false);
  });

  it("agent_shake_request needs an agentId", () => {
    expect(
      agentShakeRequestSchema.safeParse({
        type: "agent_shake_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(true);
    expect(
      agentShakeRequestSchema.safeParse({ type: "agent_shake_request", requestId: "r1" }).success,
    ).toBe(false);
  });

  it("agent_shake_response carries a shaken result or a bare nothing_to_shake", () => {
    const shaken = agentShakeResponseSchema.parse({
      type: "agent_shake_response",
      requestId: "r1",
      payload: {
        outcome: "shaken",
        shakeId: "s1",
        tokensBefore: 84000,
        estimatedTokensAfter: 31000,
        regions: 12,
      },
    });
    expect(shaken.payload).toMatchObject({ shakeId: "s1", estimatedTokensAfter: 31000 });
    expect(
      agentShakeResponseSchema.safeParse({
        type: "agent_shake_response",
        requestId: "r1",
        payload: { outcome: "nothing_to_shake", tokensBefore: 900 },
      }).success,
    ).toBe(true);
    for (const payload of [{ outcome: "partial", tokensBefore: 1 }, { outcome: "shaken" }]) {
      expect(
        agentShakeResponseSchema.safeParse({
          type: "agent_shake_response",
          requestId: "r1",
          payload,
        }).success,
      ).toBe(false);
    }
  });

  it("rejects a compaction event with an unknown phase, unknown reason, or no compactionId", () => {
    expect(
      agentStreamEventSchema.safeParse({ kind: "compaction", compactionId: "c1", phase: "done" })
        .success,
    ).toBe(false);
    expect(
      agentStreamEventSchema.safeParse({
        kind: "compaction",
        compactionId: "c1",
        phase: "started",
        reason: "auto",
      }).success,
    ).toBe(false);
    expect(agentStreamEventSchema.safeParse({ kind: "compaction", phase: "started" }).success).toBe(
      false,
    );
  });

  it("agent_new_session_response carries cancelled", () => {
    expect(
      agentNewSessionResponseSchema.safeParse({
        type: "agent_new_session_response",
        requestId: "r1",
        payload: { cancelled: false },
      }).success,
    ).toBe(true);
  });

  it("agent_switch_session_request requires sessionPath", () => {
    expect(
      agentSwitchSessionRequestSchema.safeParse({
        type: "agent_switch_session_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(false);
    expect(
      agentSwitchSessionRequestSchema.safeParse({
        type: "agent_switch_session_request",
        requestId: "r1",
        agentId: "a1",
        sessionPath: "/tmp/s.jsonl",
      }).success,
    ).toBe(true);
  });

  it("agent_fork_request requires entryId; agent_fork_response carries text and the new agent", () => {
    expect(
      agentForkRequestSchema.safeParse({
        type: "agent_fork_request",
        requestId: "r1",
        agentId: "a1",
        entryId: "e1",
      }).success,
    ).toBe(true);
    expect(
      agentForkResponseSchema.safeParse({
        type: "agent_fork_response",
        requestId: "r1",
        payload: { text: "original prompt", agent: { agentId: "a2" } },
      }).success,
    ).toBe(true);
  });

  it("agent_fork_response accepts the new agent and images, and requires the agent", () => {
    const withNew = agentForkResponseSchema.safeParse({
      type: "agent_fork_response",
      requestId: "r1",
      payload: {
        text: "prompt",
        agent: { agentId: "a2", title: "Fork" },
        images: [{ mimeType: "image/png", data: "AAAA" }],
      },
    });
    expect(withNew.success).toBe(true);
    if (withNew.success) {
      expect(withNew.data.payload.agent.agentId).toBe("a2");
      expect(withNew.data.payload.images).toHaveLength(1);
    }
    expect(
      agentForkResponseSchema.safeParse({
        type: "agent_fork_response",
        requestId: "r1",
        payload: { text: "prompt", agent: {} },
      }).success,
    ).toBe(false);
  });

  it("agent_fork_messages_response carries a list of entryId/text pairs", () => {
    const result = agentForkMessagesResponseSchema.safeParse({
      type: "agent_fork_messages_response",
      requestId: "r1",
      payload: { messages: [{ entryId: "e1", text: "first" }] },
    });
    expect(result.success).toBe(true);
  });

  it("agent_clone_response carries cancelled", () => {
    expect(
      agentCloneResponseSchema.safeParse({
        type: "agent_clone_response",
        requestId: "r1",
        payload: { cancelled: false },
      }).success,
    ).toBe(true);
  });

  it("agent_set_session_name_request requires name", () => {
    expect(
      agentSetSessionNameRequestSchema.safeParse({
        type: "agent_set_session_name_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(false);
    expect(
      agentSetSessionNameRequestSchema.safeParse({
        type: "agent_set_session_name_request",
        requestId: "r1",
        agentId: "a1",
        name: "my-feature-work",
      }).success,
    ).toBe(true);
  });

  it("agent_export_html_response carries a path; outputPath is optional on the request", () => {
    expect(
      agentExportHtmlRequestSchema.safeParse({
        type: "agent_export_html_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(true);
    expect(
      agentExportHtmlResponseSchema.safeParse({
        type: "agent_export_html_response",
        requestId: "r1",
        payload: { path: "/tmp/session.html" },
      }).success,
    ).toBe(true);
  });

  it("agent_set_model_request requires provider + modelId", () => {
    expect(
      agentSetModelRequestSchema.safeParse({
        type: "agent_set_model_request",
        requestId: "r1",
        agentId: "a1",
        provider: "anthropic",
      }).success,
    ).toBe(false);
    expect(
      agentSetModelRequestSchema.safeParse({
        type: "agent_set_model_request",
        requestId: "r1",
        agentId: "a1",
        provider: "anthropic",
        modelId: "claude-sonnet-4-20250514",
      }).success,
    ).toBe(true);
  });

  it("agent_cycle_model_response allows a null model (single-model case)", () => {
    expect(
      agentCycleModelResponseSchema.safeParse({
        type: "agent_cycle_model_response",
        requestId: "r1",
        payload: { model: null },
      }).success,
    ).toBe(true);
  });
  it("agent_set_thinking round-trips and requires agentId + level", () => {
    expect(
      agentSetThinkingRequestSchema.safeParse({
        type: "agent_set_thinking_request",
        requestId: "r1",
        agentId: "a1",
        level: "high",
      }).success,
    ).toBe(true);
    expect(
      agentSetThinkingRequestSchema.safeParse({
        type: "agent_set_thinking_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(false);
    expect(
      agentSetThinkingResponseSchema.safeParse({
        type: "agent_set_thinking_response",
        requestId: "r1",
        payload: { agentId: "a1", level: "off" },
      }).success,
    ).toBe(true);
  });

  it("agent_thinking_levels round-trips with a levels array", () => {
    expect(
      agentThinkingLevelsRequestSchema.safeParse({
        type: "agent_thinking_levels_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(true);
    expect(
      agentThinkingLevelsResponseSchema.safeParse({
        type: "agent_thinking_levels_response",
        requestId: "r1",
        payload: { agentId: "a1", levels: ["off", "low", "medium", "high"] },
      }).success,
    ).toBe(true);
  });

  it("agent_last_assistant_text_response allows a null text", () => {
    expect(
      agentLastAssistantTextResponseSchema.safeParse({
        type: "agent_last_assistant_text_response",
        requestId: "r1",
        payload: { text: null },
      }).success,
    ).toBe(true);
  });

  it("registers every new type in the session message union", () => {
    const messages: Record<string, unknown> = {
      agent_session_stats_request: { agentId: "a1" },
      agent_session_stats_response: { payload: {} },
      agent_compact_request: { agentId: "a1" },
      agent_compact_response: { payload: {} },
      agent_shake_request: { agentId: "a1" },
      agent_shake_response: { payload: { outcome: "nothing_to_shake", tokensBefore: 0 } },
      agent_new_session_request: { agentId: "a1" },
      agent_new_session_response: { payload: { cancelled: false } },
      agent_switch_session_request: { agentId: "a1", sessionPath: "/tmp/s.jsonl" },
      agent_switch_session_response: { payload: { cancelled: false } },
      agent_fork_request: { agentId: "a1", entryId: "e1" },
      agent_fork_response: { payload: { text: "x", agent: { agentId: "a2" } } },
      agent_fork_messages_request: { agentId: "a1" },
      agent_fork_messages_response: { payload: { messages: [] } },
      agent_clone_request: { agentId: "a1" },
      agent_clone_response: { payload: { cancelled: false } },
      agent_set_session_name_request: { agentId: "a1", name: "n" },
      agent_set_session_name_response: {},
      agent_export_html_request: { agentId: "a1" },
      agent_export_html_response: { payload: { path: "/tmp/s.html" } },
      agent_set_model_request: { agentId: "a1", provider: "anthropic", modelId: "m1" },
      agent_set_model_response: { payload: {} },
      agent_cycle_model_request: { agentId: "a1" },
      agent_cycle_model_response: { payload: {} },
      agent_last_assistant_text_request: { agentId: "a1" },
      agent_last_assistant_text_response: { payload: { text: null } },
      agent_list_commands_request: { agentId: "a1" },
      agent_list_commands_response: { payload: { commands: [] } },
      agent_set_thinking_request: { agentId: "a1", level: "high" },
      agent_set_thinking_response: { payload: { agentId: "a1", level: "high" } },
      agent_thinking_levels_request: { agentId: "a1" },
      agent_thinking_levels_response: { payload: { agentId: "a1", levels: ["off"] } },
    };
    for (const [type, extra] of Object.entries(messages)) {
      const result = sessionMessageSchema.safeParse({ type, requestId: "r1", ...extra });
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });
});

describe("command discovery (sprint-040)", () => {
  it("requires agentId on agent_list_commands_request", () => {
    expect(
      agentListCommandsRequestSchema.safeParse({
        type: "agent_list_commands_request",
        requestId: "r1",
      }).success,
    ).toBe(false);
    expect(
      agentListCommandsRequestSchema.safeParse({
        type: "agent_list_commands_request",
        requestId: "r1",
        agentId: "a1",
      }).success,
    ).toBe(true);
  });

  it("accepts a populated commands array covering every field kind", () => {
    const result = agentListCommandsResponseSchema.safeParse({
      type: "agent_list_commands_response",
      requestId: "r1",
      payload: {
        commands: [
          {
            name: "review",
            id: "review",
            description: "Run a code review extension command",
            source: "extension",
            scope: "project",
            path: ".pi/agent/extensions/review.ts",
          },
          { name: "standup" },
        ],
      },
    });
    expect(result.success).toBe(true);
  });

  it("tolerates unknown extra fields on command entries and the payload (passthrough)", () => {
    const result = agentListCommandsResponseSchema.safeParse({
      type: "agent_list_commands_response",
      requestId: "r1",
      payload: {
        commands: [{ name: "ship", fromTheFuture: true }],
        fromTheFutureToo: 1,
      },
    });
    expect(result.success).toBe(true);
  });
});

describe("extension packs (sprint-057)", () => {
  const pack = {
    id: "core",
    title: "Core",
    description: "Curated core pack",
    packages: [
      { source: "npm:pi-memctx", identity: "npm:pi-memctx", addedIn: "0.0.1", status: "installed" },
    ],
  };

  it("extension_packs_list_request/_response parse with a lastSync-absent response", () => {
    expect(
      extensionPacksListRequestSchema.safeParse({
        type: "extension_packs_list_request",
        requestId: "r1",
      }).success,
    ).toBe(true);

    const result = extensionPacksListResponseSchema.safeParse({
      type: "extension_packs_list_response",
      requestId: "r1",
      autoSync: true,
      selected: ["core"],
      packs: [pack],
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.lastSync).toBeUndefined();
  });

  it("lastSync accepts exactly { at, outcome } as a summary, never installed/failures", () => {
    const result = extensionPacksListResponseSchema.safeParse({
      type: "extension_packs_list_response",
      requestId: "r1",
      autoSync: true,
      selected: [],
      packs: [],
      lastSync: { at: "2026-08-13T00:00:00.000Z", outcome: "ok" },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.lastSync).toEqual({ at: "2026-08-13T00:00:00.000Z", outcome: "ok" });
      expect(result.data.lastSync).not.toHaveProperty("installed");
      expect(result.data.lastSync).not.toHaveProperty("failures");
    }
  });

  it("tolerates an unknown future EntryInfo.status, SyncReport failure reason, and lastSync outcome", () => {
    const futureEntry = {
      ...pack,
      packages: [{ ...pack.packages[0], status: "quarantined_future" }],
    };
    expect(
      extensionPacksListResponseSchema.safeParse({
        type: "extension_packs_list_response",
        requestId: "r1",
        autoSync: true,
        selected: [],
        packs: [futureEntry],
        lastSync: { at: "2026-08-13T00:00:00.000Z", outcome: "reconciled_future" },
      }).success,
    ).toBe(true);

    const setResult = extensionPacksSetResponseSchema.safeParse({
      type: "extension_packs_set_response",
      requestId: "r1",
      autoSync: true,
      selected: ["core"],
      packs: [pack],
      ok: true,
      report: {
        at: "2026-08-13T00:00:00.000Z",
        outcome: "reconciled_future",
        installed: [],
        failures: [
          {
            identity: "npm:pi-memctx",
            source: "npm:pi-memctx",
            pack: "core",
            reason: "quantum_flux",
            message: "boom",
          },
        ],
      },
    });
    expect(setResult.success).toBe(true);
  });

  it("parses syncInProgress, report removed/kept, failure action and extension_packs_changed", () => {
    const set = {
      type: "extension_packs_set_response",
      requestId: "r1",
      autoSync: true,
      selected: ["core"],
      packs: [pack],
      ok: true,
      syncInProgress: false,
      report: {
        at: "2026-08-13T00:00:00.000Z",
        outcome: "partial",
        installed: [],
        removed: ["npm:old"],
        kept: [{ identity: "npm:shared", source: "npm:shared", pack: "core" }],
        failures: [
          {
            identity: "npm:x",
            source: "npm:x",
            pack: "core",
            reason: "r",
            message: "m",
            action: "remove",
          },
        ],
      },
    };
    const parsed = extensionPacksSetResponseSchema.safeParse(set);
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.report?.removed).toEqual(["npm:old"]);
    expect(
      extensionPacksListResponseSchema.safeParse({
        type: "extension_packs_list_response",
        requestId: "r1",
        autoSync: true,
        selected: [],
        packs: [],
        syncInProgress: true,
      }).success,
    ).toBe(true);
    expect(
      sessionMessageSchema.safeParse({ type: "extension_packs_changed", reason: "sync_started" })
        .success,
    ).toBe(true);
    expect(sessionMessageSchema.safeParse({ type: "extension_packs_changed" }).success).toBe(false);
  });

  it("extension_packs_set_request validates with and without packs (manual-sync trigger)", () => {
    expect(
      extensionPacksSetRequestSchema.safeParse({
        type: "extension_packs_set_request",
        requestId: "r1",
        packs: ["core"],
      }).success,
    ).toBe(true);
    const manual = extensionPacksSetRequestSchema.safeParse({
      type: "extension_packs_set_request",
      requestId: "r1",
    });
    expect(manual.success).toBe(true);
    if (manual.success) expect(manual.data.packs).toBeUndefined();
  });

  it("extension_packs_set_response: ok:false + error validates without report; ok:true validates with report", () => {
    const rejected = extensionPacksSetResponseSchema.safeParse({
      type: "extension_packs_set_response",
      requestId: "r1",
      autoSync: true,
      selected: [],
      packs: [pack],
      ok: false,
      error: "unknown pack slug: nope",
    });
    expect(rejected.success).toBe(true);
    if (rejected.success) expect(rejected.data.report).toBeUndefined();

    const accepted = extensionPacksSetResponseSchema.safeParse({
      type: "extension_packs_set_response",
      requestId: "r1",
      autoSync: true,
      selected: ["core"],
      packs: [pack],
      ok: true,
      report: {
        at: "2026-08-13T00:00:00.000Z",
        outcome: "ok",
        installed: ["npm:pi-memctx"],
        failures: [],
      },
    });
    expect(accepted.success).toBe(true);
  });

  it("parses both pairs through the session-message union", () => {
    expect(
      sessionMessageSchema.safeParse({ type: "extension_packs_list_request", requestId: "r1" })
        .success,
    ).toBe(true);
    expect(
      sessionMessageSchema.safeParse({
        type: "extension_packs_set_request",
        requestId: "r1",
        packs: ["core"],
      }).success,
    ).toBe(true);
  });
});

describe("provider auth (sprint-055)", () => {
  it("all five request/response pairs parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      provider_auth_list_request: { type: "provider_auth_list_request", requestId: "r1" },
      provider_auth_list_response: {
        type: "provider_auth_list_response",
        requestId: "r1",
        payload: { ok: true, providers: [] },
      },
      provider_auth_login_request: {
        type: "provider_auth_login_request",
        requestId: "r1",
        provider: "openai",
        authType: "api_key",
      },
      provider_auth_login_response: {
        type: "provider_auth_login_response",
        requestId: "r1",
        payload: { ok: true, flowId: "f1" },
      },
      provider_auth_respond_request: {
        type: "provider_auth_respond_request",
        requestId: "r1",
        flowId: "f1",
        promptId: "p1",
        value: "sk-test",
      },
      provider_auth_respond_response: {
        type: "provider_auth_respond_response",
        requestId: "r1",
        payload: { ok: true },
      },
      provider_auth_cancel_request: {
        type: "provider_auth_cancel_request",
        requestId: "r1",
        flowId: "f1",
      },
      provider_auth_cancel_response: {
        type: "provider_auth_cancel_response",
        requestId: "r1",
        payload: { ok: true },
      },
      provider_auth_logout_request: {
        type: "provider_auth_logout_request",
        requestId: "r1",
        provider: "openai",
      },
      provider_auth_logout_response: {
        type: "provider_auth_logout_response",
        requestId: "r1",
        payload: { ok: true },
      },
      provider_custom_save_request: {
        type: "provider_custom_save_request",
        requestId: "r1",
        name: "Lab",
        baseUrl: "https://x/v1",
      },
      provider_custom_save_response: {
        type: "provider_custom_save_response",
        requestId: "r1",
        payload: { ok: true, provider: "lab", models: ["m1"] },
      },
      provider_custom_remove_request: {
        type: "provider_custom_remove_request",
        requestId: "r1",
        provider: "lab",
      },
      provider_custom_remove_response: {
        type: "provider_custom_remove_response",
        requestId: "r1",
        payload: { ok: true },
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("every response payload requires ok — missing ok fails validation", () => {
    const responseSchemas = [
      providerAuthListResponseSchema,
      providerAuthLoginResponseSchema,
      providerAuthRespondResponseSchema,
      providerAuthCancelResponseSchema,
      providerAuthLogoutResponseSchema,
    ] as const;
    const bases: Record<string, unknown> = {
      provider_auth_list_response: {},
      provider_auth_login_response: {},
      provider_auth_respond_response: {},
      provider_auth_cancel_response: {},
      provider_auth_logout_response: {},
    };
    for (const schema of responseSchemas) {
      const type = (schema.shape.type as z.ZodLiteral<string>).value;
      const missingOk = schema.safeParse({
        type,
        requestId: "r1",
        payload: bases[type],
      });
      expect(missingOk.success, `${type} without ok should fail`).toBe(false);

      const withOk = schema.safeParse({
        type,
        requestId: "r1",
        payload: { ...(bases[type] as object), ok: false, error: "boom" },
      });
      expect(withOk.success, `${type} with ok should pass`).toBe(true);
    }
  });

  it('providerAuthInfoSchema accepts configured: true/false/"unknown" and rejects other values', () => {
    const base = { id: "openai", name: "OpenAI", authTypes: ["api_key"] as const };
    expect(providerAuthInfoSchema.safeParse({ ...base, configured: true }).success).toBe(true);
    expect(providerAuthInfoSchema.safeParse({ ...base, configured: false }).success).toBe(true);
    expect(providerAuthInfoSchema.safeParse({ ...base, configured: "unknown" }).success).toBe(true);
    expect(providerAuthInfoSchema.safeParse({ ...base, configured: "yes" }).success).toBe(false);
    expect(providerAuthInfoSchema.safeParse({ ...base, configured: 1 }).success).toBe(false);
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [providerAuthListRequestSchema, { type: "provider_auth_list_request", requestId: "r1" }],
      [
        providerAuthListResponseSchema,
        {
          type: "provider_auth_list_response",
          requestId: "r1",
          payload: { ok: true, providers: [] },
        },
      ],
      [
        providerAuthLoginRequestSchema,
        {
          type: "provider_auth_login_request",
          requestId: "r1",
          provider: "openai",
          authType: "api_key",
        },
      ],
      [
        providerAuthLoginResponseSchema,
        { type: "provider_auth_login_response", requestId: "r1", payload: { ok: true } },
      ],
      [
        providerAuthRespondRequestSchema,
        {
          type: "provider_auth_respond_request",
          requestId: "r1",
          flowId: "f1",
          promptId: "p1",
          value: "v",
        },
      ],
      [
        providerAuthRespondResponseSchema,
        { type: "provider_auth_respond_response", requestId: "r1", payload: { ok: true } },
      ],
      [
        providerAuthCancelRequestSchema,
        { type: "provider_auth_cancel_request", requestId: "r1", flowId: "f1" },
      ],
      [
        providerAuthCancelResponseSchema,
        { type: "provider_auth_cancel_response", requestId: "r1", payload: { ok: true } },
      ],
      [
        providerAuthLogoutRequestSchema,
        { type: "provider_auth_logout_request", requestId: "r1", provider: "openai" },
      ],
      [
        providerAuthLogoutResponseSchema,
        { type: "provider_auth_logout_response", requestId: "r1", payload: { ok: true } },
      ],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success, `${message.type} should parse with an unknown field`).toBe(true);
      if (result.success) {
        expect((result.data as Record<string, unknown>).fromTheFuture).toBe("kept");
      }
    }
  });

  it("provider_auth_flow_event validates through the session envelope via the passthrough fallback, not a union entry", () => {
    // Deliberately NOT in `sessionMessageSchema` — this proves the passthrough fallback covers it.
    expect(
      sessionMessageSchema.safeParse({
        type: "provider_auth_flow_event",
        flowId: "f1",
        event: { kind: "info", message: "hi" },
      }).success,
    ).toBe(false);

    const envelope = sessionEnvelopeSchema.safeParse({
      type: "session",
      message: {
        type: "provider_auth_flow_event",
        flowId: "f1",
        event: { kind: "info", message: "hi" },
      },
    });
    expect(envelope.success).toBe(true);
  });
});

describe("extension UI (sprint-066)", () => {
  const baseRequest = {
    type: "agent_ui_request",
    requestId: "wire-1",
    agentId: "a1",
    method: "confirm",
    expectsResponse: true,
    payload: { message: "Proceed?" },
    createdAt: 1_700_000_000_000,
  };

  it("all six message types parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      agent_ui_request: baseRequest,
      agent_ui_resolved: {
        type: "agent_ui_resolved",
        requestId: "wire-1",
        agentId: "a1",
        reason: "answered",
      },
      agent_ui_respond_request: {
        type: "agent_ui_respond_request",
        requestId: "r1",
        uiRequestId: "wire-1",
        response: { confirmed: true },
      },
      agent_ui_respond_response: {
        type: "agent_ui_respond_response",
        requestId: "r1",
        payload: { ok: true },
      },
      agent_ui_list_request: { type: "agent_ui_list_request", requestId: "r1" },
      agent_ui_list_response: {
        type: "agent_ui_list_response",
        requestId: "r1",
        payload: { ok: true, pending: [], surfaces: [] },
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("both response schemas require ok under payload — missing ok fails validation", () => {
    const missingOk = agentUiRespondResponseSchema.safeParse({
      type: "agent_ui_respond_response",
      requestId: "r1",
      payload: {},
    });
    expect(missingOk.success).toBe(false);

    const withOk = agentUiRespondResponseSchema.safeParse({
      type: "agent_ui_respond_response",
      requestId: "r1",
      payload: { ok: false, error: "not_found" },
    });
    expect(withOk.success).toBe(true);

    const listMissingOk = agentUiListResponseSchema.safeParse({
      type: "agent_ui_list_response",
      requestId: "r1",
      payload: { pending: [], surfaces: [] },
    });
    expect(listMissingOk.success).toBe(false);

    const listWithOk = agentUiListResponseSchema.safeParse({
      type: "agent_ui_list_response",
      requestId: "r1",
      payload: { ok: true, pending: [], surfaces: [] },
    });
    expect(listWithOk.success).toBe(true);
  });

  it("agent_ui_request validates with surfaceKey/removed/timeoutMs all absent, and with all three present", () => {
    expect(agentUiRequestSchema.safeParse(baseRequest).success).toBe(true);
    expect(
      agentUiRequestSchema.safeParse({
        ...baseRequest,
        surfaceKey: "status:build",
        removed: false,
        timeoutMs: 30_000,
      }).success,
    ).toBe(true);
  });

  it("createdAt/updatedAt accept both an epoch-ms number and an ISO string", () => {
    expect(
      agentUiRequestSchema.safeParse({ ...baseRequest, createdAt: 1_700_000_000_000 }).success,
    ).toBe(true);
    expect(
      agentUiRequestSchema.safeParse({ ...baseRequest, createdAt: "2026-08-20T00:00:00.000Z" })
        .success,
    ).toBe(true);

    const surface = {
      agentId: "a1",
      method: "setStatus",
      surfaceKey: "status:build",
      payload: { text: "building" },
    };
    expect(
      agentUiSurfaceSchema.safeParse({ ...surface, updatedAt: 1_700_000_000_000 }).success,
    ).toBe(true);
    expect(
      agentUiSurfaceSchema.safeParse({ ...surface, updatedAt: "2026-08-20T00:00:00.000Z" }).success,
    ).toBe(true);
  });

  it("payload accepts an arbitrary nested record and survives a parse round-trip byte-for-byte", () => {
    const nested = { message: "Proceed?", meta: { nested: { deep: [1, 2, { a: "b" }] } } };
    const result = agentUiRequestSchema.safeParse({ ...baseRequest, payload: nested });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.payload).toEqual(nested);
    }

    const pendingResult = agentUiPendingRequestSchema.safeParse({
      requestId: "wire-1",
      agentId: "a1",
      method: "confirm",
      expectsResponse: true,
      payload: nested,
      createdAt: 1_700_000_000_000,
    });
    expect(pendingResult.success).toBe(true);
    if (pendingResult.success) {
      expect(pendingResult.data.payload).toEqual(nested);
    }
  });

  it("agentUiResponseSchema accepts {}, {value}, {confirmed}, {cancelled}, and an unknown extra field", () => {
    expect(agentUiResponseSchema.safeParse({}).success).toBe(true);
    expect(agentUiResponseSchema.safeParse({ value: "hello" }).success).toBe(true);
    expect(agentUiResponseSchema.safeParse({ confirmed: true }).success).toBe(true);
    expect(agentUiResponseSchema.safeParse({ cancelled: true }).success).toBe(true);
    const withExtra = agentUiResponseSchema.safeParse({ fromTheFuture: "kept" });
    expect(withExtra.success).toBe(true);
    if (withExtra.success) {
      expect((withExtra.data as Record<string, unknown>).fromTheFuture).toBe("kept");
    }
  });

  it("reason and error accept an undocumented string value (open-string rule)", () => {
    expect(
      agentUiResolvedSchema.safeParse({
        type: "agent_ui_resolved",
        requestId: "wire-1",
        agentId: "a1",
        reason: "some-future-reason",
      }).success,
    ).toBe(true);
    expect(
      agentUiRespondResponseSchema.safeParse({
        type: "agent_ui_respond_response",
        requestId: "r1",
        payload: { ok: false, error: "some-future-error" },
      }).success,
    ).toBe(true);
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [agentUiRequestSchema, baseRequest],
      [
        agentUiResolvedSchema,
        { type: "agent_ui_resolved", requestId: "wire-1", agentId: "a1", reason: "answered" },
      ],
      [
        agentUiRespondRequestSchema,
        {
          type: "agent_ui_respond_request",
          requestId: "r1",
          uiRequestId: "wire-1",
          response: {},
        },
      ],
      [
        agentUiRespondResponseSchema,
        { type: "agent_ui_respond_response", requestId: "r1", payload: { ok: true } },
      ],
      [agentUiListRequestSchema, { type: "agent_ui_list_request", requestId: "r1" }],
      [
        agentUiListResponseSchema,
        {
          type: "agent_ui_list_response",
          requestId: "r1",
          payload: { ok: true, pending: [], surfaces: [] },
        },
      ],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(
        result.success,
        `${(message as { type: string }).type} should parse with an unknown field`,
      ).toBe(true);
      if (result.success) {
        expect((result.data as Record<string, unknown>).fromTheFuture).toBe("kept");
      }
    }
  });
});

describe("viewer settings (sprint-073)", () => {
  it("all five request/response/push messages parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      viewer_settings_get_request: { type: "viewer_settings_get_request", requestId: "r1" },
      viewer_settings_get_response: {
        type: "viewer_settings_get_response",
        requestId: "r1",
        payload: { settings: { version: 1, viewers: {} } },
      },
      viewer_settings_set_request: {
        type: "viewer_settings_set_request",
        requestId: "r1",
        patch: { molviewer: { enabled: false } },
      },
      viewer_settings_set_response: {
        type: "viewer_settings_set_response",
        requestId: "r1",
        payload: { settings: { version: 1, viewers: { molviewer: { enabled: false } } } },
      },
      viewer_settings_update: {
        type: "viewer_settings_update",
        settings: { version: 1, viewers: {} },
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("viewerSettingsSchema defaults version/viewers and accepts an unknown viewer id", () => {
    expect(viewerSettingsSchema.safeParse({}).success).toBe(true);
    const defaulted = viewerSettingsSchema.parse({});
    expect(defaulted).toEqual({ version: 1, viewers: {} });

    const result = viewerSettingsSchema.safeParse({
      version: 1,
      viewers: { "totally-unknown-viewer": { enabled: true } },
    });
    expect(result.success).toBe(true);
  });

  it("viewerSettingsEntrySchema requires enabled but config is optional", () => {
    expect(viewerSettingsEntrySchema.safeParse({ enabled: true }).success).toBe(true);
    expect(
      viewerSettingsEntrySchema.safeParse({ enabled: true, config: { autoRotate: true } }).success,
    ).toBe(true);
    expect(viewerSettingsEntrySchema.safeParse({}).success).toBe(false);
  });

  it("a patch entry with only config and no enabled parses, and vice versa", () => {
    expect(viewerSettingsPatchEntrySchema.safeParse({ config: { autoRotate: true } }).success).toBe(
      true,
    );
    expect(viewerSettingsPatchEntrySchema.safeParse({ enabled: false }).success).toBe(true);
    expect(viewerSettingsPatchEntrySchema.safeParse({}).success).toBe(true);

    const request = viewerSettingsSetRequestSchema.safeParse({
      type: "viewer_settings_set_request",
      requestId: "r1",
      patch: {
        molviewer: { config: { autoRotate: true } },
        "other-viewer": { enabled: true },
      },
    });
    expect(request.success).toBe(true);
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [viewerSettingsGetRequestSchema, { type: "viewer_settings_get_request", requestId: "r1" }],
      [
        viewerSettingsGetResponseSchema,
        {
          type: "viewer_settings_get_response",
          requestId: "r1",
          payload: { settings: { version: 1, viewers: {} } },
        },
      ],
      [
        viewerSettingsSetRequestSchema,
        {
          type: "viewer_settings_set_request",
          requestId: "r1",
          patch: { molviewer: { enabled: true } },
        },
      ],
      [
        viewerSettingsSetResponseSchema,
        {
          type: "viewer_settings_set_response",
          requestId: "r1",
          payload: { settings: { version: 1, viewers: {} } },
        },
      ],
      [
        viewerSettingsUpdateSchema,
        { type: "viewer_settings_update", settings: { version: 1, viewers: {} } },
      ],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success, `${message.type} should parse with an unknown field`).toBe(true);
      if (result.success && "fromTheFuture" in result.data) {
        expect(result.data.fromTheFuture).toBe("kept");
      }
    }
  });
});

describe("skills (sprint-075/task-001)", () => {
  const fullSkill = {
    name: "code-review",
    description: "Review a diff",
    path: "/home/user/.agents/skills/code-review",
    enabled: true,
    origin: "agents_dir",
    originLabel: "~/.agents/skills",
    packageSource: "npm:some-pack",
    shadowedBy: "/home/user/.pi/agent/skills/code-review",
    symlinkTarget: "/opt/skills/code-review",
    provenance: {
      source: "npm:some-pack",
      sourceUrl: "https://npmjs.com/some-pack",
      installedAt: "2026-10-25T00:00:00Z",
    },
    disableModelInvocation: false,
    warnings: ["no description"],
    removable: true,
  };
  const fullPackage = {
    source: "npm:some-pack",
    kind: "npm" as const,
    identity: "some-pack@1.0.0",
    pinned: true,
    curated: true,
    filtered: false,
    skillCount: 3,
    enabled: true,
    resources: { extensions: 1, skills: 3, prompts: 0, themes: 0 },
  };

  it("skillInfoSchema parses every documented field and a bare required-only row", () => {
    expect(skillInfoSchema.safeParse(fullSkill).success).toBe(true);
    expect(
      skillInfoSchema.safeParse({
        name: "bare",
        path: "/x",
        enabled: false,
        origin: "agent_dir",
        originLabel: "agent dir",
        removable: false,
      }).success,
    ).toBe(true);
  });

  it("skillInfoSchema accepts an unknown origin string (append-only)", () => {
    const result = skillInfoSchema.safeParse({ ...fullSkill, origin: "totally_new_origin" });
    expect(result.success).toBe(true);
  });

  it("piPackageInfoSchema parses every documented field", () => {
    expect(piPackageInfoSchema.safeParse(fullPackage).success).toBe(true);
  });

  it("skills_list_request / skills_list_response / skills_set_enabled_* / skills_changed parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      skills_list_request: { type: "skills_list_request", requestId: "r1" },
      skills_list_response: {
        type: "skills_list_response",
        requestId: "r1",
        ok: true,
        skills: [fullSkill],
        packages: [fullPackage],
      },
      skills_set_enabled_request: {
        type: "skills_set_enabled_request",
        requestId: "r1",
        path: "/home/user/.agents/skills/code-review",
        enabled: false,
      },
      skills_set_enabled_response: {
        type: "skills_set_enabled_response",
        requestId: "r1",
        ok: true,
        skills: [fullSkill],
        packages: [fullPackage],
      },
      skills_changed: { type: "skills_changed", reason: "mutation" },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("skill categories: list fields optional, set_categories request/response parse via the union", () => {
    const category = {
      id: "qm",
      label: "Quantum chemistry",
      always: false,
      default: true,
      enabled: false,
      skillCount: 3,
    };
    const withCategories = {
      ...fullPackage,
      skillCategories: { setup: "Run init.", categories: [category] },
    };
    expect(piPackageInfoSchema.safeParse(fullPackage).success).toBe(true);
    expect(piPackageInfoSchema.safeParse(withCategories).success).toBe(true);
    expect(skillInfoSchema.safeParse({ ...fullSkill, category: "qm" }).success).toBe(true);
    expect(
      piPackageInfoSchema.safeParse({
        ...fullPackage,
        skillCategories: { categories: [{ ...category, skillCount: "3" }] },
      }).success,
    ).toBe(false);
    const request = {
      type: "skills_set_categories_request",
      requestId: "r1",
      source: "npm:pi-pack",
      enabled: { qm: false },
    };
    expect(sessionMessageSchema.safeParse(request).success).toBe(true);
    expect(
      sessionMessageSchema.safeParse({
        type: "skills_set_categories_response",
        requestId: "r1",
        ok: false,
        error: "invalid_category",
        skills: [],
        packages: [withCategories],
      }).success,
    ).toBe(true);
    expect(
      skillsSetCategoriesRequestSchema.safeParse({ ...request, enabled: { qm: "no" } }).success,
    ).toBe(false);
    expect(
      skillsSetCategoriesRequestSchema.safeParse({ ...request, source: undefined }).success,
    ).toBe(false);
  });

  it("a set_enabled request without path or enabled is rejected", () => {
    expect(
      skillsSetEnabledRequestSchema.safeParse({
        type: "skills_set_enabled_request",
        requestId: "r1",
      }).success,
    ).toBe(false);
    expect(
      skillsSetEnabledRequestSchema.safeParse({
        type: "skills_set_enabled_request",
        requestId: "r1",
        path: "/x",
      }).success,
    ).toBe(false);
    expect(
      skillsSetEnabledRequestSchema.safeParse({
        type: "skills_set_enabled_request",
        requestId: "r1",
        enabled: true,
      }).success,
    ).toBe(false);
  });

  it("a list response with an unknown ok:false error string still parses (domain error, not rpc_error)", () => {
    const result = skillsListResponseSchema.safeParse({
      type: "skills_list_response",
      requestId: "r1",
      ok: false,
      error: "settings_unreadable",
      skills: [],
      packages: [],
    });
    expect(result.success).toBe(true);
  });

  it("skills_changed with an unknown reason string parses (append-only)", () => {
    const result = skillsChangedSchema.safeParse({
      type: "skills_changed",
      reason: "some_future_reason",
    });
    expect(result.success).toBe(true);
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [skillInfoSchema, fullSkill],
      [piPackageInfoSchema, fullPackage],
      [skillsListRequestSchema, { type: "skills_list_request", requestId: "r1" }],
      [
        skillsListResponseSchema,
        {
          type: "skills_list_response",
          requestId: "r1",
          ok: true,
          skills: [],
          packages: [],
        },
      ],
      [
        skillsSetEnabledRequestSchema,
        { type: "skills_set_enabled_request", requestId: "r1", path: "/x", enabled: true },
      ],
      [
        skillsSetEnabledResponseSchema,
        {
          type: "skills_set_enabled_response",
          requestId: "r1",
          ok: true,
          skills: [],
          packages: [],
        },
      ],
      [skillsChangedSchema, { type: "skills_changed", reason: "mutation" }],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success, `${message.type} should parse with an unknown field`).toBe(true);
      if (result.success && "fromTheFuture" in result.data) {
        expect(result.data.fromTheFuture).toBe("kept");
      }
    }
  });
});

describe("skills remove / update_all (sprint-076/task-001)", () => {
  const fullSkill = {
    name: "code-review",
    description: "Review a diff",
    path: "/home/user/.agents/skills/code-review",
    enabled: true,
    origin: "agents_dir",
    originLabel: "~/.agents/skills",
    removable: true,
  };
  const fullPackage = {
    source: "npm:some-pack",
    kind: "npm" as const,
    identity: "some-pack@1.0.0",
    pinned: true,
    curated: true,
    filtered: false,
    skillCount: 3,
    enabled: true,
    resources: { extensions: 1, skills: 3, prompts: 0, themes: 0 },
  };
  const fullItemResult = {
    target: "agent-skills",
    ok: false,
    error: "update_failed",
    stderr: "network unreachable",
  };

  it("itemResultSchema parses every documented field and a bare required-only row", () => {
    expect(itemResultSchema.safeParse(fullItemResult).success).toBe(true);
    expect(itemResultSchema.safeParse({ target: "pi-packages", ok: true }).success).toBe(true);
  });

  it("skills_remove_request requires a string path (packages are removed by pi_packages_remove_request)", () => {
    expect(
      skillsRemoveRequestSchema.safeParse({
        type: "skills_remove_request",
        requestId: "r1",
        path: "/home/user/.agents/skills/code-review",
      }).success,
    ).toBe(true);
    expect(
      skillsRemoveRequestSchema.safeParse({
        type: "skills_remove_request",
        requestId: "r1",
        packageSource: "npm:some-pack",
      }).success,
    ).toBe(false);
  });

  it("skills_remove_request / skills_remove_response / skills_update_all_* parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      skills_remove_request: {
        type: "skills_remove_request",
        requestId: "r1",
        path: "/home/user/.agents/skills/code-review",
      },
      skills_remove_response: {
        type: "skills_remove_response",
        requestId: "r1",
        ok: true,
        skills: [fullSkill],
        packages: [fullPackage],
      },
      skills_update_all_request: { type: "skills_update_all_request", requestId: "r1" },
      skills_update_all_response: {
        type: "skills_update_all_response",
        requestId: "r1",
        ok: true,
        results: [fullItemResult, { target: "pi-packages", ok: true }],
        skills: [fullSkill],
        packages: [fullPackage],
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("a remove response with an unknown ok:false error string and a stderr tail still parses", () => {
    const result = skillsRemoveResponseSchema.safeParse({
      type: "skills_remove_response",
      requestId: "r1",
      ok: false,
      error: "remove_failed",
      stderr: "some stderr tail",
      skills: [],
      packages: [],
    });
    expect(result.success).toBe(true);
  });

  it("an update_all response with mixed ok/failed results parses", () => {
    const result = skillsUpdateAllResponseSchema.safeParse({
      type: "skills_update_all_response",
      requestId: "r1",
      ok: true,
      results: [
        { target: "agent-skills", ok: true },
        { target: "pi-packages", ok: false, error: "update_failed", stderr: "boom" },
      ],
      skills: [],
      packages: [],
    });
    expect(result.success).toBe(true);
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [skillsRemoveRequestSchema, { type: "skills_remove_request", requestId: "r1", path: "/x" }],
      [
        skillsRemoveResponseSchema,
        { type: "skills_remove_response", requestId: "r1", ok: true, skills: [], packages: [] },
      ],
      [itemResultSchema, fullItemResult],
      [skillsUpdateAllRequestSchema, { type: "skills_update_all_request", requestId: "r1" }],
      [
        skillsUpdateAllResponseSchema,
        {
          type: "skills_update_all_response",
          requestId: "r1",
          ok: true,
          results: [],
          skills: [],
          packages: [],
        },
      ],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success).toBe(true);
      if (result.success && "fromTheFuture" in result.data) {
        expect(result.data.fromTheFuture).toBe("kept");
      }
    }
  });
});

describe("skills preview / install (sprint-077/task-002)", () => {
  const fullPreviewSkill = {
    name: "code-review",
    description: "Review a diff",
    relPath: "skills/code-review",
    warnings: ["missing license"],
    valid: true,
    exists: false,
  };
  const fullSkill = {
    name: "code-review",
    description: "Review a diff",
    path: "/home/user/.agents/skills/code-review",
    enabled: true,
    origin: "agents_dir",
    originLabel: "~/.agents/skills",
    removable: true,
  };
  const fullPackage = {
    source: "npm:some-pack",
    kind: "npm" as const,
    identity: "some-pack@1.0.0",
    pinned: true,
    curated: true,
    filtered: false,
    skillCount: 3,
    enabled: false,
    resources: { extensions: 0, skills: 0, prompts: 0, themes: 0 },
  };

  it("previewSkillSchema parses every documented field and a bare required-only row", () => {
    expect(previewSkillSchema.safeParse(fullPreviewSkill).success).toBe(true);
    expect(
      previewSkillSchema.safeParse({
        name: "code-review",
        relPath: "skills/code-review",
        valid: true,
        exists: false,
      }).success,
    ).toBe(true);
  });

  it("skills_preview_request requires only source", () => {
    const result = skillsPreviewRequestSchema.safeParse({
      type: "skills_preview_request",
      requestId: "r1",
      source: "vercel-labs/agent-skills",
    });
    expect(result.success).toBe(true);
  });

  it("skills_preview_response parses the package-kind shape (no skills to pick) and the skills_repo shape", () => {
    expect(
      skillsPreviewResponseSchema.safeParse({
        type: "skills_preview_response",
        requestId: "r1",
        ok: true,
        kind: "pi_npm",
        source: "npm:some-pack",
        skills: [],
      }).success,
    ).toBe(true);
    expect(
      skillsPreviewResponseSchema.safeParse({
        type: "skills_preview_response",
        requestId: "r1",
        ok: true,
        kind: "skills_repo",
        source: "vercel-labs/agent-skills",
        skills: [fullPreviewSkill],
      }).success,
    ).toBe(true);
  });

  it("a skills_preview_response domain failure still carries kind/source", () => {
    const result = skillsPreviewResponseSchema.safeParse({
      type: "skills_preview_response",
      requestId: "r1",
      ok: false,
      error: "no_valid_skills",
      kind: "skills_repo",
      source: "vercel-labs/agent-skills",
      skills: [],
    });
    expect(result.success).toBe(true);
  });

  it("skills_install_request accepts source alone and source+skills+replace", () => {
    expect(
      skillsInstallRequestSchema.safeParse({
        type: "skills_install_request",
        requestId: "r1",
        source: "npm:some-pack",
      }).success,
    ).toBe(true);
    expect(
      skillsInstallRequestSchema.safeParse({
        type: "skills_install_request",
        requestId: "r1",
        source: "vercel-labs/agent-skills",
        skills: ["code-review", "docs"],
        replace: true,
      }).success,
    ).toBe(true);
  });

  it("skills_install_response parses mixed ok/failed results", () => {
    const result = skillsInstallResponseSchema.safeParse({
      type: "skills_install_response",
      requestId: "r1",
      ok: true,
      results: [
        { target: "code-review", ok: true },
        { target: "docs", ok: false, error: "name_exists" },
      ],
      skills: [fullSkill],
      packages: [fullPackage],
    });
    expect(result.success).toBe(true);
  });

  it("skills_preview_request / _response / skills_install_request / _response parse through the session-message union", () => {
    const cases: Record<string, unknown> = {
      skills_preview_request: {
        type: "skills_preview_request",
        requestId: "r1",
        source: "vercel-labs/agent-skills",
      },
      skills_preview_response: {
        type: "skills_preview_response",
        requestId: "r1",
        ok: true,
        kind: "skills_repo",
        source: "vercel-labs/agent-skills",
        skills: [fullPreviewSkill],
      },
      skills_install_request: {
        type: "skills_install_request",
        requestId: "r1",
        source: "vercel-labs/agent-skills",
        skills: ["code-review"],
      },
      skills_install_response: {
        type: "skills_install_response",
        requestId: "r1",
        ok: true,
        results: [{ target: "code-review", ok: true }],
        skills: [fullSkill],
        packages: [fullPackage],
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
    }
  });

  it("unknown extra fields survive a parse round-trip on every new schema (passthrough)", () => {
    const schemas = [
      [previewSkillSchema, fullPreviewSkill],
      [
        skillsPreviewRequestSchema,
        { type: "skills_preview_request", requestId: "r1", source: "vercel-labs/agent-skills" },
      ],
      [
        skillsPreviewResponseSchema,
        {
          type: "skills_preview_response",
          requestId: "r1",
          ok: true,
          kind: "pi_npm",
          source: "npm:some-pack",
          skills: [],
        },
      ],
      [
        skillsInstallRequestSchema,
        { type: "skills_install_request", requestId: "r1", source: "npm:some-pack" },
      ],
      [
        skillsInstallResponseSchema,
        {
          type: "skills_install_response",
          requestId: "r1",
          ok: true,
          results: [],
          skills: [],
          packages: [],
        },
      ],
    ] as const;
    for (const [schema, message] of schemas) {
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success).toBe(true);
      if (result.success && "fromTheFuture" in result.data) {
        expect(result.data.fromTheFuture).toBe("kept");
      }
    }
  });
});

describe("agent todos (sprint-079/task-002)", () => {
  const task = {
    id: 1,
    subject: "Write tests",
    status: "in_progress",
    activeForm: "writing tests",
  };
  const snapshot = {
    agentId: "a1",
    seq: 3,
    tasks: [task, { id: 2, subject: "Ship", status: "pending" }],
  };

  it("parses every member of the family through sessionMessageSchema", () => {
    const messages = [
      { type: "agent_todos_list_request", requestId: "r1", agentId: "a1" },
      { type: "agent_todos_list_response", requestId: "r1", snapshot },
      { type: "agent_todos_list_response", requestId: "r1", ok: false, error: "not_found" },
      { type: "agent_todos_update", snapshot },
    ];
    for (const message of messages) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${message.type} should parse`).toBe(true);
    }
  });

  it("never accepts a deleted task: the daemon drops tombstones", () => {
    const withDeleted = {
      ...snapshot,
      tasks: [{ id: 1, subject: "Gone", status: "deleted" }],
    };
    expect(agentTodosSnapshotSchema.safeParse(withDeleted).success).toBe(false);
    expect(
      agentTodosUpdateSchema.safeParse({ type: "agent_todos_update", snapshot: withDeleted })
        .success,
    ).toBe(false);
  });

  it("keeps unknown fields on every level (append-only wire)", () => {
    const update = agentTodosUpdateSchema.parse({
      type: "agent_todos_update",
      future: 1,
      snapshot: { ...snapshot, futureSnap: 2, tasks: [{ ...task, futureTask: 3 }] },
    });
    expect(update).toMatchObject({ future: 1, snapshot: { futureSnap: 2 } });
    expect(update.snapshot.tasks[0]).toMatchObject({ futureTask: 3 });
    expect(
      agentTodosListRequestSchema.parse({
        type: "agent_todos_list_request",
        requestId: "r1",
        agentId: "a1",
        extra: true,
      }),
    ).toMatchObject({ extra: true });
  });

  it("parses an old-daemon snapshot without `truncated`, and an error with an unlisted reason", () => {
    const parsed = agentTodosListResponseSchema.parse({
      type: "agent_todos_list_response",
      requestId: "r1",
      snapshot,
    });
    expect(parsed.snapshot?.truncated).toBeUndefined();
    expect(parsed.ok).toBeUndefined();
    expect(
      agentTodosListResponseSchema.safeParse({
        type: "agent_todos_list_response",
        requestId: "r1",
        ok: false,
        error: "some_future_reason",
      }).success,
    ).toBe(true);
  });

  it("does not enforce the daemon-side caps, so a newer daemon can raise them", () => {
    const tasks = Array.from({ length: AGENT_TODOS_MAX_TASKS + 50 }, (_, i) => ({
      id: i + 1,
      subject: "x".repeat(AGENT_TODO_MAX_SUBJECT_CHARS + 1),
      status: "pending",
    }));
    expect(agentTodosSnapshotSchema.safeParse({ agentId: "a1", seq: 1, tasks }).success).toBe(true);
    expect(AGENT_TODOS_MAX_TASKS).toBe(200);
  });
});

describe("daemon_status_* (sprint-084/task-002)", () => {
  const status = {
    version: "0.0.1",
    startedAt: 1,
    uptimeMs: 2,
    pid: 3,
    nodeVersion: "v22.0.0",
    memory: { rss: 1, heapUsed: 1, heapTotal: 1 },
    cpuPercent: 0,
    eventLoopLagMs: 0,
    agentsByStatus: { idle: 1 },
    clients: [
      { clientId: "c1", clientType: "web", connectedAt: 1, transport: "direct" },
      { clientId: "c2", clientType: "cli", connectedAt: 2, transport: "relay", appVersion: "x/1" },
    ],
  };

  it("every message is a sessionMessageSchema member and keeps unknown fields", () => {
    const cases = [
      [daemonStatusRequestSchema, { type: "daemon_status_request", requestId: "r" }],
      [
        daemonStatusResponseSchema,
        { type: "daemon_status_response", requestId: "r", payload: status },
      ],
      [
        daemonStatusSubscribeRequestSchema,
        { type: "daemon_status_subscribe_request", requestId: "r" },
      ],
      [
        daemonStatusSubscribeResponseSchema,
        {
          type: "daemon_status_subscribe_response",
          requestId: "r",
          payload: { ok: true, intervalMs: 5000, status },
        },
      ],
      [
        daemonStatusSubscribeResponseSchema,
        {
          type: "daemon_status_subscribe_response",
          requestId: "r",
          payload: { ok: false, error: "not_supported" },
        },
      ],
      [
        daemonStatusUnsubscribeRequestSchema,
        { type: "daemon_status_unsubscribe_request", requestId: "r" },
      ],
      [
        daemonStatusUnsubscribeResponseSchema,
        { type: "daemon_status_unsubscribe_response", requestId: "r", payload: { ok: true } },
      ],
      [daemonStatusUpdateSchema, { type: "daemon_status_update", payload: status }],
    ] as const;
    for (const [schema, message] of cases) {
      expect(sessionMessageSchema.safeParse(message).success, message.type).toBe(true);
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success, message.type).toBe(true);
      if (result.success) expect(result.data).toHaveProperty("fromTheFuture", "kept");
    }
  });

  it("DaemonStatus and DaemonClientInfo are passthrough", () => {
    const parsed = daemonStatusSchema.parse({
      ...status,
      extra: 1,
      clients: [{ ...status.clients[0], extraClient: 2 }],
    });
    expect(parsed).toHaveProperty("extra", 1);
    expect(parsed.clients[0]).toHaveProperty("extraClient", 2);
  });

  it("advertises daemonObservability next to the handler-less daemonStatusRpc", () => {
    expect(Object.keys(SERVER_FEATURES)).toContain("daemonObservability");
    expect(Object.keys(SERVER_FEATURES)).toContain("daemonStatusRpc");
  });
});

describe("daemon_logs_* / daemon_log_lines (sprint-085/task-001)", () => {
  const line = { time: 1, level: "warn", msg: "m", fields: { a: 1 } };

  it("every message is a sessionMessageSchema member and keeps unknown fields", () => {
    const cases = [
      [
        daemonLogsSubscribeRequestSchema,
        { type: "daemon_logs_subscribe_request", requestId: "r", minLevel: "info", tail: 10 },
      ],
      [
        daemonLogsSubscribeResponseSchema,
        {
          type: "daemon_logs_subscribe_response",
          requestId: "r",
          payload: {
            ok: true,
            minLevel: "debug",
            effectiveLevel: "info",
            lines: [line],
            dropped: 0,
          },
        },
      ],
      [
        daemonLogsSubscribeResponseSchema,
        {
          type: "daemon_logs_subscribe_response",
          requestId: "r",
          payload: { ok: false, error: "invalid_tail" },
        },
      ],
      [
        daemonLogsUnsubscribeRequestSchema,
        { type: "daemon_logs_unsubscribe_request", requestId: "r" },
      ],
      [
        daemonLogsUnsubscribeResponseSchema,
        { type: "daemon_logs_unsubscribe_response", requestId: "r", payload: { ok: true } },
      ],
      [daemonLogLinesSchema, { type: "daemon_log_lines", lines: [line], dropped: 3 }],
    ] as const;
    for (const [schema, message] of cases) {
      expect(sessionMessageSchema.safeParse(message).success, message.type).toBe(true);
      const result = schema.safeParse({ ...message, fromTheFuture: "kept" });
      expect(result.success, message.type).toBe(true);
      if (result.success) expect(result.data).toHaveProperty("fromTheFuture", "kept");
    }
  });

  it("lets invalid minLevel/tail reach the handler and tolerates unknown levels", () => {
    expect(
      daemonLogsSubscribeRequestSchema.safeParse({
        type: "daemon_logs_subscribe_request",
        requestId: "r",
        minLevel: "loud",
        tail: 1001,
      }).success,
    ).toBe(true);
    expect(
      daemonLogLinesSchema.safeParse({
        type: "daemon_log_lines",
        lines: [{ time: 1, level: "audit", msg: "", extra: 1 }],
        dropped: 0,
      }).success,
    ).toBe(true);
  });

  it("advertises daemonObservability next to the handler-less daemonStatusRpc", () => {
    expect(Object.keys(SERVER_FEATURES)).toContain("daemonObservability");
  });
});

describe("pi_packages_* (Settings → Extensions → Installed packages)", () => {
  const pkg = {
    source: "npm:pi-deltabox",
    kind: "npm" as const,
    identity: "pi-deltabox",
    pinned: false,
    curated: false,
    filtered: false,
    skillCount: 0,
    enabled: true,
    resources: { extensions: 2, skills: 0, prompts: 1, themes: 0 },
  };

  it("every request and answer parses through the session-message union", () => {
    const cases: Record<string, unknown> = {
      pi_packages_list_request: { type: "pi_packages_list_request", requestId: "r1" },
      pi_packages_list_response: {
        type: "pi_packages_list_response",
        requestId: "r1",
        ok: true,
        packages: [pkg],
      },
      pi_packages_install_request: {
        type: "pi_packages_install_request",
        requestId: "r1",
        source: "pi install npm:pi-deltabox",
      },
      pi_packages_install_response: {
        type: "pi_packages_install_response",
        requestId: "r1",
        ok: false,
        error: "install_failed",
        stderr: "npm ERR! 404",
        packages: [],
      },
      pi_packages_remove_request: {
        type: "pi_packages_remove_request",
        requestId: "r1",
        source: "npm:pi-deltabox",
      },
      pi_packages_remove_response: {
        type: "pi_packages_remove_response",
        requestId: "r1",
        ok: true,
        packages: [],
      },
      pi_packages_set_enabled_request: {
        type: "pi_packages_set_enabled_request",
        requestId: "r1",
        source: "npm:pi-deltabox",
        enabled: false,
      },
      pi_packages_set_enabled_response: {
        type: "pi_packages_set_enabled_response",
        requestId: "r1",
        ok: true,
        packages: [{ ...pkg, enabled: false }],
      },
    };
    for (const [type, message] of Object.entries(cases)) {
      const result = sessionMessageSchema.safeParse(message);
      expect(result.success, `${type} should parse`).toBe(true);
      expect(result.data?.type).toBe(type);
    }
  });

  it("a set-enabled request without a boolean enabled does not match its schema", () => {
    expect(
      sessionMessageSchema.safeParse({
        type: "pi_packages_set_enabled_request",
        requestId: "r1",
        source: "npm:x",
        enabled: "no",
      }).success,
    ).toBe(false);
  });
});

const parse = (message: unknown): boolean => sessionMessageSchema.safeParse(message).success;

describe("agent stream subscription messages", () => {
  const page = {
    type: "agent_stream_subscribe_response",
    requestId: "r1",
    ok: true,
    agentId: "a1",
    timelineId: "t1",
    items: [{ any: "row" }],
    seqStart: 3,
    seqEnd: 7,
    hasOlder: true,
  };

  it("parses a subscribe request and bounds its limit to 0..500", () => {
    const base = { type: "agent_stream_subscribe_request", requestId: "r1", agentId: "a1" };
    expect(parse(base)).toBe(true);
    expect(parse({ ...base, limit: 0 })).toBe(true);
    expect(parse({ ...base, limit: 500 })).toBe(true);
    expect(parse({ ...base, limit: 501 })).toBe(false);
    expect(parse({ ...base, limit: -1 })).toBe(false);
    expect(parse({ ...base, limit: 1.5 })).toBe(false);
    expect(parse({ type: base.type, requestId: "r1" })).toBe(false);
  });

  it("accepts known with a null seqEnd and rejects a malformed known", () => {
    const base = { type: "agent_stream_subscribe_request", agentId: "a1" };
    expect(parse({ ...base, known: { timelineId: "t1", seqEnd: null } })).toBe(true);
    expect(parse({ ...base, known: { timelineId: "t1", seqEnd: 9 } })).toBe(true);
    expect(parse({ ...base, known: { timelineId: "t1" } })).toBe(false);
    expect(parse({ ...base, known: { seqEnd: 9 } })).toBe(false);
  });

  it("parses the page answer, an empty timeline's null seqEnd, and needs timelineId and hasOlder", () => {
    expect(parse(page)).toBe(true);
    expect(parse({ ...page, items: [], seqStart: 0, seqEnd: null, hasOlder: false })).toBe(true);
    const { timelineId: _t, ...noId } = page;
    const { hasOlder: _h, ...noOlder } = page;
    expect(parse(noId)).toBe(false);
    expect(parse(noOlder)).toBe(false);
  });

  it("parses an unchanged answer without items and a refusal without items", () => {
    expect(
      parse({
        type: "agent_stream_subscribe_response",
        ok: true,
        agentId: "a1",
        timelineId: "t1",
        seqEnd: 7,
        unchanged: true,
      }),
    ).toBe(true);
    expect(
      parse({
        type: "agent_stream_subscribe_response",
        ok: true,
        agentId: "a1",
        timelineId: "t1",
        seqEnd: 7,
      }),
    ).toBe(false);
    for (const error of ["not_found", "too_many_subscriptions"]) {
      expect(parse({ type: "agent_stream_subscribe_response", ok: false, error })).toBe(true);
    }
    expect(parse({ type: "agent_stream_subscribe_response", ok: false, error: "nope" })).toBe(
      false,
    );
    expect(parse({ type: "agent_stream_subscribe_response", ok: false })).toBe(false);
  });

  it("parses unsubscribe, which needs an agentId, and its ok answer", () => {
    expect(parse({ type: "agent_stream_unsubscribe_request", agentId: "a1" })).toBe(true);
    expect(parse({ type: "agent_stream_unsubscribe_request" })).toBe(false);
    expect(parse({ type: "agent_stream_unsubscribe_response", ok: true })).toBe(true);
    expect(parse({ type: "agent_stream_unsubscribe_response", ok: false })).toBe(false);
  });
});

const streamEventOk = (event: unknown): boolean => agentStreamEventSchema.safeParse(event).success;
const toolDetailOk = (tool: unknown): boolean => toolCallDetailSchema.safeParse(tool).success;

describe("custom_message and tool stream details", () => {
  it("accepts a custom_message with and without text and images, rejects a missing customType", () => {
    const ok = streamEventOk;
    expect(ok({ kind: "custom_message", customType: "x" })).toBe(true);
    expect(
      ok({
        kind: "custom_message",
        customType: "x",
        text: "hi",
        images: [{ mimeType: "image/png", data: "AA==" }],
      }),
    ).toBe(true);
    expect(ok({ kind: "custom_message", text: "hi" })).toBe(false);
    expect(
      ok({
        kind: "custom_message",
        customType: "x",
        details: { a: 1 },
        detailsCut: [{ path: "/a", omittedBytes: 3 }],
      }),
    ).toBe(true);
  });
  it("accepts a generic tool detail and rejects the removed kinds", () => {
    const ok = toolDetailOk;
    expect(
      ok({
        kind: "tool",
        name: "probe_lookup",
        arguments: { city: "Paris" },
        argumentsCut: [{ path: "/a", omittedBytes: 3 }],
      }),
    ).toBe(true);
    expect(ok({ kind: "tool" })).toBe(false);
    expect(ok({ kind: "fetch" })).toBe(false);
    expect(ok({ kind: "task" })).toBe(false);
  });
});

describe("context settings", () => {
  const base = {
    enabled: true,
    methodOrder: "shake_then_summarize",
    thresholdPercent: -1,
    thresholdTokens: -1,
  };

  it("accepts the sentinel and in-range thresholds", () => {
    for (const [thresholdPercent, thresholdTokens] of [
      [-1, -1],
      [10, 25_000],
      [95, 500_000],
    ]) {
      expect(
        contextCompactionSettingsSchema.safeParse({ ...base, thresholdPercent, thresholdTokens })
          .success,
      ).toBe(true);
    }
  });

  it("rejects out-of-range thresholds and unknown method orders", () => {
    for (const bad of [
      { thresholdPercent: 9 },
      { thresholdPercent: 96 },
      { thresholdPercent: 0 },
      { thresholdTokens: 24_999 },
      { thresholdTokens: 500_001 },
      { methodOrder: "shake_only" },
    ]) {
      expect(contextCompactionSettingsSchema.safeParse({ ...base, ...bad }).success).toBe(false);
      expect(
        contextSettingsSetRequestSchema.safeParse({
          type: "context_settings_set_request",
          requestId: "r",
          compaction: bad,
        }).success,
      ).toBe(false);
    }
  });

  it("set request accepts a partial patch; update carries the full document", () => {
    expect(
      contextSettingsSetRequestSchema.safeParse({
        type: "context_settings_set_request",
        requestId: "r",
        compaction: { enabled: false },
      }).success,
    ).toBe(true);
    expect(
      contextSettingsUpdateSchema.safeParse({ type: "context_settings_update", compaction: base })
        .success,
    ).toBe(true);
    expect(
      contextSettingsUpdateSchema.safeParse({ type: "context_settings_update", compaction: {} })
        .success,
    ).toBe(false);
  });
});
