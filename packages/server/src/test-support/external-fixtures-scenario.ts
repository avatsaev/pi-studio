import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";

import { encodeFileTransferFrame } from "@av-pi-studio/protocol";

import type { MockAgentSession } from "../agent/providers/mock/mock-provider.js";
import type { DevBootstrapHandle } from "../daemon/dev-bootstrap.js";
import { LogTap } from "../logging/log-tap.js";
import { createLogger, type Logger } from "../logging/logger.js";
import { listeningPort, messageOf, type TestClient, type WireFrame } from "./daemon-test-client.js";

/**
 * The scripted dev-daemon scenario behind the external-client wire fixtures
 * (swe/architecture/external-client-fixtures.md). Shared by the Layer B contract test
 * (`daemon/external-fixtures-e2e.test.ts`) and the recorder script
 * (`scripts/record-external-fixtures.ts`), so what is recorded is exactly what is verified.
 *
 * Drives every daemon-output type through its real path and returns the FIRST captured frame per
 * fixture variant key (the manifest `file` stem, e.g. `agent_stream.tool_call.partial`). Matching
 * is by predicate over the frame log, never by index.
 */

/** The dev daemon must be started with at least this `mockTurnDelayMs` so a mock turn is still
 *  running when `interrupt_agent` arrives (`turn_canceled`). */
export const SCENARIO_MOCK_TURN_DELAY_MS = 150;

/**
 * Dev-daemon options the scenario needs: the turn delay plus a tapped silent-output logger, so the
 * `daemon_logs_*` stage 2 steps have a stream (`logTap` is shared with the bootstrap's service).
 */
export function scenarioDaemonOptions(): {
  logger: Logger;
  logTap: LogTap;
  mockTurnDelayMs: number;
} {
  const logTap = new LogTap();
  const logger = createLogger({
    level: "info",
    tap: logTap,
    stdoutStream: new PassThrough(),
    pretty: false,
  });
  return { logger, logTap, mockTurnDelayMs: SCENARIO_MOCK_TURN_DELAY_MS };
}

/** Fixture-variant key for `frame`, or `undefined` when the frame is not a fixtured variant. */
export function variantKey(frame: WireFrame): string | undefined {
  const m = messageOf(frame);
  const type = String(m.type);
  switch (type) {
    case "status":
      return "status.server_info";
    case "agent_stream": {
      const event = m.event as {
        kind: string;
        method?: string;
        partial?: boolean;
        tool?: { kind?: string; details?: unknown };
        details?: unknown;
      };
      const variant =
        event.kind === "compaction"
          ? event.method === "shake"
            ? ".shake"
            : ""
          : event.kind === "custom_message"
            ? event.details !== undefined
              ? ".details"
              : ""
            : event.kind !== "tool_call"
              ? ""
              : event.partial
                ? ".partial"
                : event.tool?.kind === "tool"
                  ? event.tool.details !== undefined
                    ? ".tool.details"
                    : ".tool"
                  : "";
      return `agent_stream.${event.kind}${variant}`;
    }
    case "agent_update":
      if ("model" in m) return "agent_update.model";
      return "status" in m ? "agent_update" : undefined;
    case "agent_ui_request":
      return `agent_ui_request.${String(m.method)}${m.removed === true ? ".removed" : ""}`;
    case "agent_ui_resolved":
      return `agent_ui_resolved.${String(m.reason)}`;
    case "agent_ui_respond_response": {
      const payload = m.payload as { ok: boolean; error?: string };
      return payload.ok ? "agent_ui_respond_response.ok" : "agent_ui_respond_response.not_found";
    }
    case "file_download_response":
      return m.ok === true ? type : "file_download_response.rejected";
    case "agent_stream_subscribe_response":
      if (m.ok !== true) return `${type}.refused`;
      if (m.unchanged === true) return `${type}.unchanged`;
      // The page fixture shows an item: an empty page (a draft's subscription) is not it.
      return (m.items as unknown[]).length > 0 ? type : undefined;
    case "pong":
    case "context_settings_response":
    case "context_settings_update":
    case "daemon_status_response":
    case "daemon_status_subscribe_response":
    case "daemon_status_unsubscribe_response":
    case "daemon_status_update":
    case "daemon_logs_subscribe_response":
    case "daemon_logs_unsubscribe_response":
    case "daemon_log_lines":
    case "list_agents_response":
    case "agent_archived":
    case "create_agent_response":
    case "agent_prompt_response":
    case "agent_deleted":
    case "agent_stream_unsubscribe_response":
    case "fetch_agent_timeline_response":
    case "agent_session_stats_response":
    case "agent_shake_response":
    case "interrupt_response":
    case "agent_ui_list_response":
    case "rpc_error":
    case "file_download_cancel_response":
    case "file_upload_response":
    case "file_upload_complete":
    case "create_terminal_response":
    case "subscribe_terminal_response":
    case "list_terminals_response":
    case "rename_terminal_response":
    case "capture_terminal_response":
    case "kill_terminal_response":
    case "terminals_update":
      return type;
    default:
      return undefined;
  }
}

const isStream =
  (kind: string, extra: (event: Record<string, unknown>) => boolean = () => true) =>
  (frame: WireFrame): boolean => {
    const m = messageOf(frame);
    if (m.type !== "agent_stream") return false;
    const event = m.event as Record<string, unknown>;
    return event.kind === kind && extra(event);
  };

const isType =
  (type: string, extra: (m: WireFrame) => boolean = () => true) =>
  (frame: WireFrame): boolean => {
    const m = messageOf(frame);
    return m.type === type && extra(m);
  };

/** Text of the file the scenario downloads; the fixtures only pin its shape, never its bytes. */
const SCENARIO_DOWNLOAD_TEXT = "synthetic fixture download body\n";

/** `Begin → Chunk → End` upload frames (client → daemon) for `stream`, with fake literal content. */
function uploadFrames(stream: number, transferId: string): Uint8Array[] {
  return [
    encodeFileTransferFrame({ opcode: "Begin", stream, meta: { transferId, fileName: "up.txt" } }),
    encodeFileTransferFrame({
      opcode: "Chunk",
      stream,
      data: new TextEncoder().encode("synthetic fixture upload body\n"),
    }),
    encodeFileTransferFrame({ opcode: "End", stream, ok: true }),
  ];
}

/**
 * File transfer, all inside a temp dir: a whole-file download, a guarded ranged one, a rejected
 * one and a cancel for an idle stream; upload with `ack: true` driven as a client
 * (Begin/Chunk/End), then the `file_upload_complete` push.
 */
async function runFileTransferSteps(client: TestClient): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-fixture-"));
  try {
    const downloadPath = join(dir, "download.txt");
    await writeFile(downloadPath, SCENARIO_DOWNLOAD_TEXT);
    const first = await client.rpc("file_download_request", { path: downloadPath });
    // A guarded range over the file's real size and mtime, as a resuming client sends it.
    const ranged = await client.rpc("file_download_request", {
      path: downloadPath,
      offset: 8,
      length: 16,
      ifUnchanged: { size: first.totalBytes, mtimeMs: first.mtimeMs },
    });
    if (ranged.ok !== true)
      throw new Error(`ranged download was rejected: ${String(ranged.error)}`);
    // A rejection (no such file) and a cancel for a stream nothing runs on (the cancel outcome
    // that is the same every run; `ok: true` needs a download still in flight).
    await client.rpc("file_download_request", { path: join(dir, "missing.txt") });
    await client.rpc("file_download_cancel_request", { stream: 200 });

    const transferId = "scenario-upload";
    const uploadPath = join(dir, "upload.txt");
    const upload = await client.rpc("file_upload_request", {
      path: uploadPath,
      transferId,
      ack: true,
    });
    for (const frame of uploadFrames(Number(upload.stream), transferId)) client.ws.send(frame);
    await client.waitFor(isType("file_upload_complete"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Terminal control RPCs against one real PTY running a plain `/bin/sh` (never the user's shell or
 * its rc files). The terminal is always killed, even when a step fails.
 */
async function runTerminalSteps(client: TestClient): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-fixture-"));
  let slot: number | undefined;
  try {
    const created = await client.rpc("create_terminal_request", {
      workspaceId: "workspace-1",
      cwd: dir,
      shell: "/bin/sh",
      name: "terminal-1",
      cols: 80,
      rows: 24,
    });
    const terminal = created.terminal;
    if (typeof terminal !== "object" || terminal === null || !("slot" in terminal)) {
      throw new Error("create_terminal_response carries no terminal slot");
    }
    slot = Number(terminal.slot);
    await client.waitFor(isType("terminals_update"));
    await client.rpc("subscribe_terminal_request", { slot, cols: 80, rows: 24 });
    await client.rpc("list_terminals_request");
    await client.rpc("rename_terminal_request", { slot, name: "scenario-renamed" });
    await client.rpc("capture_terminal_request", { slot });
    await client.rpc("kill_terminal_request", { slot });
    slot = undefined;
  } finally {
    if (slot !== undefined) await client.rpc("kill_terminal_request", { slot });
    await rm(dir, { recursive: true, force: true });
  }
}

export async function runExternalFixtureScenario(
  dev: DevBootstrapHandle,
  client: TestClient,
): Promise<Map<string, WireFrame>> {
  const { rpc, waitFor } = client;
  const createAgent = async (initialPrompt?: string): Promise<string> => {
    const created = await rpc("create_agent_request", {
      config: { provider: "mock", cwd: "/tmp" },
      ...(initialPrompt !== undefined ? { initialPrompt } : {}),
    });
    return (created.payload as { agentId: string }).agentId;
  };
  // `MockAgentSession.emitUiRequest` is deliberately not part of the provider-neutral
  // `AgentSession` contract; the dev handle's `manager` is the sanctioned test seam to reach it.
  const mockSession = (agentId: string): MockAgentSession => {
    const session = dev.manager.get(agentId)?.session;
    if (!session) throw new Error(`no live session for ${agentId}`);
    return session as MockAgentSession;
  };
  // `create_agent_request` and `send_agent_prompt` answer once the prompt is accepted: a turn has
  // settled at the first `agent_update` of `idle` or `error` for the agent after `since` frames.
  const settledSince = (agentId: string, since: number): Promise<WireFrame> =>
    waitFor(
      (frame) =>
        client.frames.indexOf(frame) >= since &&
        isType(
          "agent_update",
          (m) => m.agentId === agentId && (m.status === "idle" || m.status === "error"),
        )(frame),
    );
  const sendAndSettle = async (agentId: string, prompt: string): Promise<void> => {
    const since = client.frames.length;
    await rpc("send_agent_prompt", { agentId, prompt });
    await settledSince(agentId, since);
  };

  // Liveness.
  client.send({ type: "ping", requestId: "scenario-ping", clientSentAt: Date.now() });
  await waitFor(isType("pong"));

  // Normal turn: user_message, turn_started, assistant_message, turn_completed, agent_update. A
  // connection receives an agent's stream only once subscribed, so the draft is watched first.
  const agentId = await createAgent();
  await client.subscribeStream(agentId, 100);
  await sendAndSettle(agentId, "hello");
  await waitFor(isStream("turn_completed"));

  // Subscription answers: a page with rows (a refresh of the live subscription), the same position
  // again (`unchanged`), an unknown agent (refused), then unsubscribe and subscribe again so the
  // steps below still receive the stream.
  const page = await client.subscribeStream(agentId, 100);
  await rpc("agent_stream_subscribe_request", {
    agentId,
    known: { timelineId: page.timelineId, seqEnd: page.seqEnd },
  });
  await rpc("agent_stream_subscribe_request", { agentId: "scenario-no-such-agent" });
  await rpc("agent_stream_unsubscribe_request", { agentId });
  await client.subscribeStream(agentId);

  // Tool call with partials, then the `#stream` kinds the normal turn never produces.
  await sendAndSettle(agentId, "#tool shell");
  // An extension tool (the generic kind) and an extension's custom message.
  await sendAndSettle(agentId, "#tool ext");
  await sendAndSettle(agentId, "#ext custom");
  await sendAndSettle(agentId, "#ext details");
  for (const recipe of ["reasoning", "fail", "error"]) {
    await sendAndSettle(agentId, `#stream ${recipe}`);
  }

  // Cancellation: send raw and interrupt once the daemon has recorded the prompt (the mock turn is
  // still pending its delay).
  const sinceSlow = client.frames.length;
  client.send({
    type: "session",
    message: {
      type: "send_agent_prompt",
      requestId: "scenario-slow",
      agentId,
      prompt: "slow turn to cancel",
    },
  });
  await waitFor(isStream("user_message", (e) => e.text === "slow turn to cancel"));
  await rpc("interrupt_agent", { agentId });
  await waitFor(isStream("turn_canceled"));
  await waitFor(isType("agent_prompt_response", (m) => m.requestId === "scenario-slow"));
  await settledSince(agentId, sinceSlow);

  // Compaction (mock holds `started` for ~1.5 s).
  await rpc("agent_compact_request", { agentId });

  // Shake: an agent of its own with tool calls to shake. The shake closes the agent's process, and
  // the steps below still drive the first agent's live session.
  const shakeAgentId = await createAgent();
  await client.subscribeStream(shakeAgentId, 100);
  await sendAndSettle(shakeAgentId, "#tool shell");
  await rpc("agent_shake_request", { agentId: shakeAgentId });
  await waitFor(isStream("compaction", (e) => e.method === "shake"));

  // Reads.
  await rpc("list_agents_request");
  await rpc("fetch_agent_timeline_request", { agentId, direction: "after" });
  await rpc("agent_session_stats_request", { agentId });

  // Extension UI: dialogs, a hand-off pair, a non-dialog, a retained surface, list, removal.
  const session = mockSession(agentId);
  session.emitUiRequest({ method: "select", payload: { title: "Pick one", options: ["a", "b"] } });
  session.emitUiRequest({
    method: "confirm",
    payload: { title: "Proceed?", message: "Apply the change?" },
  });
  session.emitUiRequest({ method: "input", payload: { title: "Name", placeholder: "name" } });
  session.emitUiRequest({ method: "editor", payload: { title: "Edit", prefill: "text" } });
  session.emitUiRequest({ method: "notify", expectsResponse: false, payload: { message: "Done" } });
  session.emitUiRequest({
    method: "setStatus",
    expectsResponse: false,
    surfaceKey: "status:build",
    payload: { statusText: "building" },
  });
  await waitFor(isType("agent_ui_request", (m) => m.method === "setStatus"));
  await rpc("agent_ui_list_request", { agentId });
  session.emitUiRequest({
    method: "setStatus",
    expectsResponse: false,
    surfaceKey: "status:build",
    removed: true,
    payload: {},
  });

  // Answered (confirm → {confirmed}, select → {value}); unknown id → not_found; timeout.
  const uiRequestId = async (method: string): Promise<string> =>
    String(
      messageOf(await waitFor(isType("agent_ui_request", (m) => m.method === method))).requestId,
    );
  await rpc("agent_ui_respond_request", {
    uiRequestId: await uiRequestId("confirm"),
    response: { confirmed: true },
  });
  await rpc("agent_ui_respond_request", {
    uiRequestId: await uiRequestId("select"),
    response: { value: "a" },
  });
  await rpc("agent_ui_respond_request", {
    uiRequestId: "unknown-request-id",
    response: { confirmed: true },
  });
  session.emitUiRequest({ method: "confirm", timeoutMs: 50, payload: { title: "Hurry" } });
  await waitFor(isType("agent_ui_resolved", (m) => m.reason === "timeout"));

  // Aborted + archived + deleted: a second agent with a dialog pending, then archive / delete.
  const doomedId = await createAgent("bye");
  await waitFor(isType("agent_update", (m) => m.agentId === doomedId && m.status === "idle"));
  mockSession(doomedId).emitUiRequest({ method: "input", payload: { title: "Never answered" } });
  await waitFor(isType("agent_ui_request", (m) => m.agentId === doomedId));
  await rpc("archive_agent", { agentId: doomedId });
  await waitFor(isType("agent_ui_resolved", (m) => m.reason === "aborted"));
  await rpc("delete_agent", { agentId: doomedId });

  // A session-less draft: the model switch is broadcast as `agent_update {model, modelProvider}`.
  const draftId = await createAgent();
  await rpc("agent_set_model_request", { agentId: draftId, provider: "mock", modelId: "mock-2" });

  // Unknown message type with a requestId → rpc_error.
  await rpc("scenario_no_such_type");

  // Stage 2 (daemonObservability): status one-shot, subscribe → push (real 5 s interval) →
  // unsubscribe; then a log subscription with a one-line backlog, a live push and unsubscribe.
  await rpc("daemon_status_request");
  await rpc("daemon_status_subscribe_request");
  await waitFor(isType("daemon_status_update"), 10_000);
  await rpc("daemon_status_unsubscribe_request");
  dev.logger.info("external fixture log line");
  await rpc("daemon_logs_subscribe_request", { minLevel: "info", tail: 1 });
  dev.logger.info("external fixture live line");
  await waitFor(isType("daemon_log_lines"), 2000);
  await rpc("daemon_logs_unsubscribe_request");

  // Context settings: a set to the defaults (idempotent whatever the dev home holds), answered
  // and broadcast; then the read.
  await rpc("context_settings_set_request", {
    compaction: {
      enabled: true,
      methodOrder: "shake_then_summarize",
      thresholdPercent: -1,
      thresholdTokens: -1,
    },
  });
  await waitFor(isType("context_settings_update"));
  await rpc("context_settings_request");

  await runFileTransferSteps(client);
  await runTerminalSteps(client);

  const captured = new Map<string, WireFrame>();
  for (const frame of client.frames) {
    const key = variantKey(frame);
    if (key !== undefined && !captured.has(key)) captured.set(key, frame);
  }

  // HTTP health (unauthenticated).
  const port = await listeningPort(dev.httpServer);
  const response = await fetch(`http://127.0.0.1:${port}/api/health`);
  captured.set("health", {
    status: response.status,
    contentType: response.headers.get("content-type"),
    body: await response.json(),
  });
  return captured;
}
