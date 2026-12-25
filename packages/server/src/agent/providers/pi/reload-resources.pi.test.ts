import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { AgentStreamEvent } from "@av-pi-studio/protocol";

import { piCommand } from "../../../runtime/self.js";
import { PiAgentClient, RELOAD_COMMAND } from "./agent.js";
import type { ProviderUiRequest } from "../../provider-contract.js";

/**
 * `reloadResources` against a real Pi process (swe/features/mcp-servers.md § Applying changes to
 * agents, D15): Pi started the way the daemon starts it — both built-in extensions loaded with
 * `-e`, the curated `rpiv-todo` pack installed — in an isolated home under /tmp, against a local
 * scripted OpenAI-compatible provider. Nothing here touches ~/.pi or ~/.pi-studio.
 *
 * The hidden `pi-studio-reload` command makes the live process re-read its resources (MCP config
 * included) through `ctx.reload()`. Pi acks a handled extension command only after its handler ran,
 * so the ack is the "done" signal; the reload sends no `session_start`/`session_shutdown` over RPC
 * (those go through the extension runner, which RPC does not forward) and, as this test pins, no
 * other event either — nothing reaches the timeline and no status flips.
 */

const MAINTENANCE_EXTENSION = fileURLToPath(
  new URL("./builtin-extensions/maintenance.ts", import.meta.url),
);
const FIGURES_EXTENSION = fileURLToPath(
  new URL("./builtin-extensions/figures.ts", import.meta.url),
);

/** A 1×1 red PNG, enough for `show_figure` to copy and describe. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const chunk = (delta: unknown, finish: string | null): unknown => ({
  id: "chatcmpl-fake",
  object: "chat.completion.chunk",
  created: 0,
  model: "fake-model",
  choices: [{ index: 0, delta, finish_reason: finish }],
});

type Reply = { text: string } | { tool: { name: string; args: Record<string, unknown> } };

/** A scripted chat-completions endpoint: `CALL_FIGURE`/`CALL_TODO` prompts call those tools. */
class FakeProvider {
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
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      messages: Array<{ role: string; content: unknown }>;
    };
    const last = body.messages.at(-1);
    const prompt = typeof last?.content === "string" ? last.content : JSON.stringify(last?.content);
    let reply: Reply = { text: "ok" };
    if (prompt.startsWith("You are a context summarization assistant")) reply = { text: "summary" };
    else if (prompt.includes("CALL_FIGURE")) {
      reply = {
        tool: {
          name: "show_figure",
          args: { path: join(workDir, "fig.png"), title: "T", look: false },
        },
      };
    } else if (prompt.includes("CALL_TODO")) {
      reply = { tool: { name: "todo", args: { action: "create", tasks: [{ subject: "Alpha" }] } } };
    }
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
                id: "call_fake",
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
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
    res.end("data: [DONE]\n\n");
  }
}
// The provider's reply needs the test root's work dir; assigned in beforeEach.
let workDir = "";

/** Minimal newline-delimited JSON-RPC MCP stdio server with the one tool `after_reload`. */
const STDIO_SERVER = `#!/usr/bin/env node
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      reply(msg, { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "probe-stdio", version: "1.0.0" } });
    } else if (msg.method === "notifications/initialized") {
      // nothing to answer
    } else if (msg.method === "tools/list") {
      reply(msg, { tools: [{ name: "after_reload", description: "post-reload tool", inputSchema: { type: "object", properties: {} } }] });
    } else if (msg.method === "tools/call") {
      reply(msg, { content: [{ type: "text", text: "hi from after_reload" }] });
    } else if (msg.id !== undefined) {
      reply(msg, {});
    }
  }
});
function reply(msg, result) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\\n");
}
`;

describe("reloadResources in a real Pi", () => {
  let root: string;
  let agentDir: string;
  let provider: FakeProvider;
  let stdioServerPath: string;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "reload-pi-"));
    agentDir = join(root, "agent");
    workDir = join(root, "work");
    mkdirSync(agentDir, { recursive: true });
    mkdirSync(workDir, { recursive: true });
    writeFileSync(join(workDir, "fig.png"), PNG);
    stdioServerPath = join(root, "stdio-server.mjs");
    writeFileSync(stdioServerPath, STDIO_SERVER);
    provider = new FakeProvider();
    await provider.start();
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
                contextWindow: 60_000,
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
        compaction: { enabled: true, reserveTokens: 8_000, keepRecentTokens: 6_000 },
        retry: { enabled: false },
        defaultProvider: "fake",
        defaultModel: "fake-model",
      }),
    );
    // The curated todo pack, installed the way the daemon's sync executor does (`pi install`).
    // The test needs the registry for this one spawn; everything else is local.
    const install = piCommand(["install", "npm:@juicesharp/rpiv-todo"]);
    if (!install) throw new Error("the bundled Pi cannot be resolved");
    execFileSync(install[0] as string, install.slice(1), {
      env: installEnv(),
      stdio: "ignore",
    });
  });

  /** The environment of one `pi` CLI child (the daemon's sync executor passes the same shape). */
  function installEnv(): NodeJS.ProcessEnv {
    return { ...process.env, HOME: root, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1" };
  }

  let session: Awaited<ReturnType<typeof startSession>> | undefined;

  /** Starts Pi the way the daemon does and collects everything it emits. */
  async function startSession() {
    const command = piCommand([
      "--mode",
      "rpc",
      "--offline",
      "-ns",
      "-nc",
      "--provider",
      "fake",
      "--model",
      "fake-model",
    ]);
    if (!command) throw new Error("the bundled Pi cannot be resolved");
    const client = new PiAgentClient({
      command,
      env: {
        HOME: root,
        PI_CODING_AGENT_DIR: agentDir,
        PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
        PI_OFFLINE: "1",
        PI_STUDIO_FIGURES_DIR: join(root, "figures"),
        PI_STUDIO_AGENT_ID: "agent-1",
      },
      builtinExtensions: [MAINTENANCE_EXTENSION, FIGURES_EXTENSION],
    });
    const started = await client.createSession({ provider: "pi", cwd: workDir });
    const events: AgentStreamEvent[] = [];
    const uiRequests: ProviderUiRequest[] = [];
    started.subscribe((event) => events.push(event));
    started.onUiRequest?.((req) => uiRequests.push(req));
    return { session: started, events, uiRequests };
  }

  afterEach(async () => {
    await session?.session.close().catch(() => {});
    session = undefined;
    await provider.stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("reloads the MCP config into the live process, emits nothing on the way, and the tools keep working", async () => {
    session = await startSession();
    const { session: pi, events, uiRequests } = session;

    // Before any change the reload already answers (the command exists in every daemon session):
    // `false` would mean the process does not list the hidden command at all.
    expect(await pi.reloadResources()).toBe(true);
    expect(events).toEqual([]);
    expect(uiRequests).toEqual([]);

    // Both hidden daemon commands stay out of the user's command list.
    const names = (await pi.listCommands?.())?.map((c) => c.name) ?? [];
    expect(names).not.toContain(RELOAD_COMMAND);
    expect(names).not.toContain("pi-studio-refresh-models");

    // A changed mcp.json: the reload applies it to the live process.
    writeFileSync(
      join(agentDir, "mcp.json"),
      JSON.stringify({
        mcpServers: { probe: { command: process.execPath, args: [stdioServerPath] } },
      }),
    );
    expect(await pi.reloadResources()).toBe(true);
    // The reload emitted NOTHING over RPC: no timeline rows, no status flip, no UI request.
    expect(events).toEqual([]);
    expect(uiRequests).toEqual([]);

    // `/mcp` lists the new server with its tool, so the reload reached Pi's MCP config.
    await pi.run("/mcp");
    const notify = uiRequests.find(
      (req) => req.method === "notify" && String(req.payload["message"]).includes("probe"),
    );
    expect(notify).toBeDefined();
    expect(String(notify?.payload["message"])).toMatch(/probe: connected, 1 tools/);

    // The built-in figures extension survived the reload: the tool runs and produces its row.
    await pi.run("CALL_FIGURE");
    // The finished row carries the result's `details`; start/partial events never do.
    const figureCall = events.find(
      (e) =>
        e.kind === "tool_call" &&
        !e.partial &&
        e.tool.kind === "tool" &&
        e.tool.name === "show_figure" &&
        e.tool.details !== undefined,
    );
    expect(figureCall).toBeDefined();
    if (figureCall?.kind === "tool_call" && figureCall.tool.kind === "tool") {
      const figure = (figureCall.tool.details as { figure?: { snapshot?: string } } | undefined)
        ?.figure;
      expect(figure?.snapshot).toBeDefined();
      expect(readdirSync(join(root, "figures", "agent-1"))).toContain(
        figure?.snapshot?.split("/").at(-1),
      );
    }

    // The curated todo pack survived the reload: the tool runs, writes its state entry and the
    // adapter still derives the list from the session file.
    await pi.run("CALL_TODO");
    const todoCall = events.find(
      (e) =>
        e.kind === "tool_call" &&
        !e.partial &&
        e.tool.kind === "tool" &&
        e.tool.name === "todo" &&
        e.tool.details !== undefined,
    );
    expect(todoCall).toBeDefined();
    if (todoCall?.kind === "tool_call" && todoCall.tool.kind === "tool") {
      const details = todoCall.tool.details as { tasks?: unknown[] } | undefined;
      expect(details?.tasks).toHaveLength(1);
    }
    expect((await pi.readTodos?.())?.tasks.map((t) => t.subject)).toEqual(["Alpha"]);
  }, 180_000);
});
