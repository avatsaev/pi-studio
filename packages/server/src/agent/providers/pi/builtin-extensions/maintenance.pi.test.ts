import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { piCommand } from "../../../../runtime/self.js";

/**
 * The automatic-maintenance extension inside a real Pi process (swe/features/context-shake.md § Automatic
 * maintenance, P2-P5): Pi started the way the daemon starts it, in an isolated home under /tmp, against a local
 * scripted OpenAI-compatible provider. Nothing here touches ~/.pi or ~/.pi-studio.
 */

const EXTENSION = fileURLToPath(new URL("./maintenance.ts", import.meta.url));
const WINDOW = 60_000;
/** Lines that make one tool result of about 6,000 tokens (Pi's estimate: four characters per token). */
const BIG_LINES = 600;

interface ChatRequest {
  system: string;
  messages: Array<{ role: string; content: unknown }>;
  /** Pi's own estimate of the request size, as the fake provider reports it back as usage. */
  tokens: number;
  text: string;
}

const chunk = (delta: unknown, finish: string | null): unknown => ({
  id: "chatcmpl-fake",
  object: "chat.completion.chunk",
  created: 0,
  model: "fake-model",
  choices: [{ index: 0, delta, finish_reason: finish }],
});

type Reply = { text: string } | { tool: { name: string; args: Record<string, unknown> } };

/** A scripted chat-completions endpoint that records every request. */
class FakeProvider {
  readonly requests: ChatRequest[] = [];
  private server: Server | undefined;
  url = "";

  async start(): Promise<void> {
    const server = createServer((req, res) => void this.handle(req, res));
    this.server = server;
    const listening = Promise.withResolvers<void>();
    server.listen(0, "127.0.0.1", () => listening.resolve());
    await listening.promise;
    this.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    const closed = Promise.withResolvers<void>();
    if (this.server) this.server.close(() => closed.resolve());
    else closed.resolve();
    await closed.promise;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const part of req) chunks.push(part as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    if (!req.url?.endsWith("/chat/completions")) {
      res.writeHead(404).end();
      return;
    }
    const body = JSON.parse(raw) as { messages: ChatRequest["messages"] };
    const system = String(
      body.messages.find((m) => m.role === "system" || m.role === "developer")?.content ?? "",
    );
    const record: ChatRequest = {
      system,
      messages: body.messages,
      tokens: Math.ceil(raw.length / 4),
      text: raw,
    };
    this.requests.push(record);
    if (record.tokens > WINDOW) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            message: `This model's maximum context length is ${WINDOW} tokens. However, your messages resulted in ${record.tokens} tokens.`,
            type: "invalid_request_error",
            code: "context_length_exceeded",
          },
        }),
      );
      return;
    }
    const reply = this.reply(record);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (value: unknown): void => void res.write(`data: ${JSON.stringify(value)}\n\n`);
    if ("text" in reply) {
      send(chunk({ role: "assistant", content: reply.text }, null));
      send(chunk({}, "stop"));
    } else {
      send(
        chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: `call_${this.requests.length}`,
                type: "function",
                function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.args) },
              },
            ],
          },
          null,
        ),
      );
      send(chunk({}, "tool_calls"));
    }
    send({
      id: "chatcmpl-fake",
      object: "chat.completion.chunk",
      created: 0,
      model: "fake-model",
      choices: [],
      usage: {
        prompt_tokens: record.tokens,
        completion_tokens: 20,
        total_tokens: record.tokens + 20,
      },
    });
    res.end("data: [DONE]\n\n");
  }

  /** `BIG` prompts run `bash` with a large output; a tool result is answered with text; a summary request is answered. */
  private reply(request: ChatRequest): Reply {
    if (request.system.startsWith("You are a context summarization assistant")) {
      return { text: "## Goal\nthe summary" };
    }
    const last = request.messages.at(-1);
    if (last?.role === "tool") return { text: "ok" };
    const prompt = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content);
    const big = /BIG (\w+)/.exec(prompt);
    if (big) {
      const command = `awk 'BEGIN { for (i = 0; i < ${BIG_LINES}; i++) print "${big[1]} output line " i " with some padding text" }'`;
      return { tool: { name: "bash", args: { command } } };
    }
    return { text: "ok" };
  }

  summaryRequests(): number {
    return this.requests.filter((r) =>
      r.system.startsWith("You are a context summarization assistant"),
    ).length;
  }
}

type PiEvent = Record<string, unknown> & { type: string };

/** A Pi RPC process: the maintenance extension loaded with `-e`, the environment the daemon would give it. */
class PiProcess {
  readonly events: PiEvent[] = [];
  private child: ChildProcessWithoutNullStreams;
  private buffer = "";
  private waiters: Array<() => void> = [];
  private exited = false;
  stderr = "";

  constructor(cwd: string, env: Record<string, string>) {
    const command = piCommand([
      "--mode",
      "rpc",
      "--offline",
      "-ne",
      "-ns",
      "-nc",
      "--provider",
      "fake",
      "--model",
      "fake-model",
      "-e",
      EXTENSION,
    ]);
    if (!command) throw new Error("the bundled Pi cannot be resolved");
    this.child = spawn(command[0] as string, command.slice(1), {
      cwd,
      env: { ...process.env, ...env },
    });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (data: string) => {
      this.buffer += data;
      for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        if (line.trim() === "") continue;
        try {
          this.events.push(JSON.parse(line) as PiEvent);
        } catch {
          // A non-JSON line is not an event.
        }
      }
      for (const waiter of this.waiters.splice(0)) waiter();
    });
    this.child.once("exit", () => {
      this.exited = true;
      for (const waiter of this.waiters.splice(0)) waiter();
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (data: string) => void (this.stderr += data));
  }

  send(command: Record<string, unknown>): void {
    this.child.stdin.write(`${JSON.stringify(command)}\n`);
  }

  /** Waits for `predicate`, re-checking whenever Pi writes an event; fails when Pi exits or `timeoutMs` passes. */
  async until(predicate: () => boolean, what: string, timeoutMs = 60_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!predicate()) {
      if (this.exited || Date.now() > deadline) {
        throw new Error(`timed out waiting for ${what}\n${this.stderr}\n${this.dump()}`);
      }
      const next = Promise.withResolvers<void>();
      this.waiters.push(next.resolve);
      // The deadline guard: a stalled Pi must fail the test, not hang it.
      const guard = setTimeout(next.resolve, Math.max(0, deadline - Date.now()));
      await next.promise;
      clearTimeout(guard);
    }
  }

  private dump(): string {
    return this.events
      .slice(-40)
      .map((e) => JSON.stringify(e).slice(0, 200))
      .join("\n");
  }

  /** Sends a prompt and waits until Pi has settled and nothing (compaction, retry) is still running. */
  async prompt(message: string): Promise<void> {
    const from = this.events.length;
    this.send({ type: "prompt", id: `p${from}`, message });
    await this.until(
      () => this.events.slice(from).some((e) => e.type === "agent_settled"),
      `agent_settled after "${message}"`,
    );
    await this.idle();
  }

  /** Polls `get_state` until no compaction or stream is running (an extension-started compaction outlives `agent_settled`). */
  async idle(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const id = `s${this.events.length}-${attempt}`;
      this.send({ type: "get_state", id });
      await this.until(
        () => this.events.some((e) => e.type === "response" && e["id"] === id),
        "get_state",
      );
      const state = this.events.find((e) => e.type === "response" && e["id"] === id) as
        | { data?: { isCompacting?: boolean; isStreaming?: boolean } }
        | undefined;
      if (!state?.data?.isCompacting && !state?.data?.isStreaming) return;
      // A running compaction ends with an event; wait for the next one rather than polling on a clock.
      const seen = this.events.length;
      await this.until(() => this.events.length > seen, "the compaction to progress");
    }
    throw new Error("Pi did not go idle");
  }

  of(type: string): PiEvent[] {
    return this.events.filter((e) => e.type === type);
  }

  /** The `entry_appended` entries of one kind. */
  entries(kind: string, customType?: string): Array<Record<string, unknown>> {
    return this.of("entry_appended")
      .map((e) => e["entry"] as Record<string, unknown>)
      .filter(
        (entry) => entry?.["type"] === kind && (!customType || entry["customType"] === customType),
      );
  }

  /** The `pi-studio-maintenance` markers, in order. */
  markers(): string[] {
    return this.of("extension_ui_request")
      .filter((e) => e["method"] === "setStatus" && e["statusKey"] === "pi-studio-maintenance")
      .map((e) => String(e["statusText"]));
  }

  compactions(): { starts: number; completed: PiEvent[]; aborted: number } {
    const ends = this.of("compaction_end");
    return {
      starts: this.of("compaction_start").length,
      completed: ends.filter((e) => e["result"] !== undefined && e["result"] !== null),
      aborted: ends.filter((e) => e["aborted"] === true).length,
    };
  }

  async stop(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const exited = Promise.withResolvers<void>();
    this.child.once("exit", () => exited.resolve());
    this.child.kill("SIGTERM");
    // A Pi that ignores SIGTERM is killed after a real-time grace period.
    const grace = setTimeout(() => this.child.kill("SIGKILL"), 3_000);
    await exited.promise;
    clearTimeout(grace);
  }
}

/** Runs `count` prompts that each add one ~6k-token tool result. */
async function runBig(session: PiProcess, count: number, from = 1): Promise<void> {
  for (let n = from; n < from + count; n++) await session.prompt(`BIG t${n}`);
}

interface Scenario {
  /** The Context settings file's compaction block. */
  settings: Record<string, unknown>;
  /** Pi's `compaction.reserveTokens`: Pi's own threshold is the window less this. */
  reserve: number;
}

describe("maintenance extension in a real Pi", () => {
  let root: string;
  let provider: FakeProvider;
  let pi: PiProcess | undefined;
  let settingsFile: string;
  let shakeDir: string;

  /** Starts Pi with an isolated home and the daemon's environment. */
  function start({ settings, reserve }: Scenario): PiProcess {
    const agentDir = join(root, "agent");
    mkdirSync(agentDir, { recursive: true });
    writeFileSync(
      join(agentDir, "models.json"),
      JSON.stringify({
        providers: {
          fake: {
            baseUrl: `${provider.url}/v1`,
            api: "openai-completions",
            apiKey: "fake-key",
            models: [
              {
                id: "fake-model",
                name: "Fake",
                reasoning: false,
                input: ["text"],
                cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                contextWindow: WINDOW,
                maxTokens: 2_000,
              },
            ],
          },
        },
      }),
    );
    writeFileSync(
      join(agentDir, "settings.json"),
      JSON.stringify({
        compaction: { enabled: true, reserveTokens: reserve, keepRecentTokens: 6_000 },
        retry: { enabled: false },
        defaultProvider: "fake",
        defaultModel: "fake-model",
      }),
    );
    writeSettings(settings);
    const work = join(root, "work");
    mkdirSync(work, { recursive: true });
    pi = new PiProcess(work, {
      HOME: root,
      PI_CODING_AGENT_DIR: agentDir,
      PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
      PI_OFFLINE: "1",
      PI_STUDIO_CONTEXT_SETTINGS: settingsFile,
      PI_STUDIO_SHAKE_DIR: shakeDir,
      PI_STUDIO_AGENT_ID: "agent-1",
    });
    return pi;
  }

  function writeSettings(compaction: Record<string, unknown>): void {
    writeFileSync(settingsFile, JSON.stringify({ version: 1, compaction }));
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "maintenance-pi-"));
    settingsFile = join(root, "context-settings.json");
    shakeDir = join(root, "shake");
    provider = new FakeProvider();
    await provider.start();
  });

  afterEach(async () => {
    // The extension logs only a problem of its own; a clean run leaves nothing on stderr.
    const problems = pi?.stderr ?? "";
    await pi?.stop();
    pi = undefined;
    await provider.stop();
    rmSync(root, { recursive: true, force: true });
    expect(problems).not.toContain("pi-studio maintenance");
  });

  it("shakes at the turn that crosses a trigger below Pi's own point, and Pi never compacts", async () => {
    const session = start({ settings: { thresholdTokens: 30_000 }, reserve: 8_000 });
    await runBig(session, 6);

    const marker = session.entries("custom", "pi-studio-shake");
    expect(marker).toHaveLength(1);
    const data = marker[0]?.["data"] as Record<string, number | boolean | string>;
    expect(data["auto"]).toBe(true);
    expect(data["tokensBefore"] as number).toBeGreaterThanOrEqual(30_000);
    expect(data["tokensAfter"] as number).toBeLessThan(data["tokensBefore"] as number);
    const edits = session.entries("context_edit");
    expect(edits.length).toBe(data["regions"]);
    // The marker is written after its edits, and both arrive live before the turn's `turn_end`.
    const appended = session.of("entry_appended").map((e) => (e["entry"] as { type: string }).type);
    expect(appended.indexOf("custom")).toBeGreaterThan(appended.lastIndexOf("context_edit") - 1);

    // The originals are in the spill file the placeholders name; the next request carries the placeholder.
    const spill = String(data["spill"]);
    expect(spill.startsWith(join(shakeDir, "agent-1"))).toBe(true);
    expect(readFileSync(spill, "utf8")).toContain("t1 output line 0 with some padding text");
    expect(readdirSync(join(shakeDir, "agent-1"))).toEqual([`${String(data["shakeId"])}.log`]);
    const after = session.of("entry_appended").length;
    expect(after).toBeGreaterThan(0);
    const last = provider.requests.at(-1) as ChatRequest;
    expect(last.text).toContain(`recover: ${spill}`);
    // The structural compaction keeps a head and a tail; the middle of the first result is gone.
    expect(last.text).not.toContain("t1 output line 300 with some padding text");
    const sizes = provider.requests.map((r) => r.tokens);
    expect(Math.max(...sizes.slice(sizes.indexOf(Math.max(...sizes)) + 1))).toBeLessThan(
      Math.max(...sizes),
    );

    const compactions = session.compactions();
    expect(compactions.starts).toBe(0);
    expect(provider.summaryRequests()).toBe(0);
  }, 120_000);

  it("asks for exactly one summary when shake cannot reach the recovery band", async () => {
    // Plain prose in the user message cannot be shaken, and the one tool result sits in the protected tail.
    const session = start({ settings: { thresholdTokens: 22_000 }, reserve: 8_000 });
    const prose = Array.from({ length: 2_400 }, (_, i) => `prose line ${i} that stays`).join("\n");
    await session.prompt(`${prose}\nBIG a`);

    expect(session.entries("context_edit")).toHaveLength(0);
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);
    const compactions = session.compactions();
    expect(compactions.completed).toHaveLength(1);
    // `ctx.compact()` from `agent_settled` runs as a manual compaction (P5).
    expect(compactions.completed[0]?.["reason"]).toBe("manual");
    expect(compactions.aborted).toBe(0);
    expect(provider.summaryRequests()).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("Summarize only: no shake, one summary at the trigger", async () => {
    const session = start({
      settings: { methodOrder: "summarize_only", thresholdTokens: 30_000 },
      reserve: 8_000,
    });
    await runBig(session, 6);

    expect(session.entries("context_edit")).toHaveLength(0);
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);
    const compactions = session.compactions();
    expect(compactions.completed).toHaveLength(1);
    expect(compactions.completed[0]?.["reason"]).toBe("manual");
    expect(compactions.aborted).toBe(0);
  }, 120_000);

  it("Auto-Compact off: nothing runs, Pi's threshold compaction is cancelled and marked, overflow still recovers", async () => {
    const session = start({ settings: { enabled: false }, reserve: 8_000 });
    // Pi's own point is 52,000 tokens: this crosses it without reaching the window.
    await runBig(session, 8);

    expect(session.entries("context_edit")).toHaveLength(0);
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);
    expect(session.markers().length).toBeGreaterThan(0);
    expect(new Set(session.markers())).toEqual(new Set(["cancel"]));
    expect(session.compactions().completed).toHaveLength(0);
    // Every cancelled attempt is announced and ended as aborted, and each is preceded by its marker.
    expect(session.compactions().aborted).toBe(session.compactions().starts);

    // The provider now refuses a request over the window; Pi's overflow recovery is never cancelled.
    await runBig(session, 3, 9);
    const overflow = session.compactions().completed.filter((e) => e["reason"] === "overflow");
    expect(overflow.length).toBeGreaterThanOrEqual(1);
  }, 240_000);

  it("a trigger above Pi's own point holds Pi's threshold compaction back until it is reached", async () => {
    // Pi's point is 20,000 tokens; the trigger is 36,000.
    const session = start({ settings: { thresholdTokens: 36_000 }, reserve: 40_000 });
    await runBig(session, 3);
    // Past Pi's point, under the trigger: Pi tried to compact and the extension cancelled it.
    expect(session.markers()).toContain("cancel");
    expect(session.compactions().completed).toHaveLength(0);
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);

    await runBig(session, 3, 4);
    // At the trigger the extension shakes, still before Pi would have compacted.
    const markers = session.entries("custom", "pi-studio-shake");
    expect(markers).toHaveLength(1);
    const data = markers[0]?.["data"] as { tokensBefore: number };
    expect(data.tokensBefore).toBeGreaterThanOrEqual(36_000);
    expect(session.compactions().completed).toHaveLength(0);
  }, 240_000);

  it("with both thresholds on Default the shake runs at Pi's own point, so Pi's check finds nothing to compact", async () => {
    // Pi's point is 30,000 tokens (P2).
    const session = start({ settings: {}, reserve: 30_000 });
    await runBig(session, 5);

    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(1);
    expect(session.compactions().starts).toBe(0);
    expect(session.markers()).toEqual([]);
  }, 120_000);

  it("with Default thresholds and nothing to shake, Pi's own compaction runs once and is not cancelled", async () => {
    const session = start({ settings: {}, reserve: 40_000 });
    const prose = Array.from({ length: 2_400 }, (_, i) => `prose line ${i} that stays`).join("\n");
    await session.prompt(`${prose}\nBIG a`);

    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);
    const compactions = session.compactions();
    expect(compactions.completed).toHaveLength(1);
    expect(compactions.completed[0]?.["reason"]).toBe("threshold");
    expect(compactions.aborted).toBe(0);
    // Pi's compaction ended the run's context, so the settle-time summary finds `null` usage and stays out.
    expect(compactions.starts).toBe(1);
    expect(session.markers()).toEqual(["proceed"]);
  }, 120_000);

  it("reloads models.json in the running process with the hidden refresh command", async () => {
    const session = start({ settings: {}, reserve: 8_000 });
    const ask = async (command: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const id = `q${session.events.length}`;
      session.send({ ...command, id });
      const isAnswer = (e: PiEvent) => e.type === "response" && e["id"] === id;
      await session.until(() => session.events.some(isAnswer), String(command.type));
      return session.events.find(isAnswer) as Record<string, unknown>;
    };
    const fakeModels = async (): Promise<string[]> => {
      const answer = await ask({ type: "get_available_models" });
      const models = (answer.data as { models: Array<{ provider: string; id: string }> }).models;
      return models.filter((m) => m.provider === "fake").map((m) => m.id);
    };
    expect(await fakeModels()).toEqual(["fake-model"]);

    const modelsPath = join(root, "agent", "models.json");
    const doc = JSON.parse(readFileSync(modelsPath, "utf8")) as {
      providers: { fake: { models: Array<Record<string, unknown>> } };
    };
    doc.providers.fake.models.push({ ...doc.providers.fake.models[0], id: "added-model" });
    writeFileSync(modelsPath, JSON.stringify(doc));
    // Pi read the file at start: without the command, the process keeps its list.
    expect(await fakeModels()).toEqual(["fake-model"]);

    const ack = await ask({ type: "prompt", message: "/pi-studio-refresh-models" });
    expect(ack).toMatchObject({ success: true, data: { disposition: "handled" } });
    expect((await fakeModels()).toSorted()).toEqual(["added-model", "fake-model"]);
    expect(
      await ask({ type: "set_model", provider: "fake", modelId: "added-model" }),
    ).toMatchObject({ success: true });
    // Nothing reached the model, and nothing was recorded in the session.
    expect(provider.requests).toHaveLength(0);
    expect(session.of("entry_appended")).toHaveLength(0);
  }, 60_000);

  it("keeps shaking after the hidden reload command rebuilt the extension runner", async () => {
    const session = start({ settings: { thresholdTokens: 30_000 }, reserve: 8_000 });
    const ask = async (command: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const id = `q${session.events.length}`;
      session.send({ ...command, id });
      const isAnswer = (e: PiEvent) => e.type === "response" && e["id"] === id;
      await session.until(() => session.events.some(isAnswer), String(command.type));
      return session.events.find(isAnswer) as Record<string, unknown>;
    };
    // The reload itself: acked only once `ctx.reload()` finished, nothing recorded, nothing emitted.
    const ack = await ask({ type: "prompt", message: "/pi-studio-reload" });
    expect(ack).toMatchObject({ success: true, data: { disposition: "handled" } });
    expect(session.of("entry_appended")).toHaveLength(0);

    // The re-created extension still shakes at the trigger.
    await runBig(session, 6);
    const marker = session.entries("custom", "pi-studio-shake");
    expect(marker).toHaveLength(1);
    const data = marker[0]?.["data"] as Record<string, number | boolean | string>;
    expect(data["auto"]).toBe(true);
    expect(data["tokensBefore"] as number).toBeGreaterThanOrEqual(30_000);
    expect(session.entries("context_edit").length).toBe(data["regions"]);
    expect(session.compactions().starts).toBe(0);
  }, 120_000);

  it("applies a settings change at the next turn of the running process", async () => {
    const session = start({
      settings: { enabled: false, thresholdTokens: 30_000 },
      reserve: 8_000,
    });
    await runBig(session, 5);
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(0);
    expect(session.entries("context_edit")).toHaveLength(0);

    writeSettings({ enabled: true, thresholdTokens: 30_000 });
    await session.prompt("BIG t6");
    expect(session.entries("custom", "pi-studio-shake")).toHaveLength(1);
  }, 240_000);
});
