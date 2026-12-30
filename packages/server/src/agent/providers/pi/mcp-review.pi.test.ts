import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { piCommand } from "../../../runtime/self.js";
import { agentCalls } from "../../../test-support/answer-then-run.js";
import { noStreams } from "../../../test-support/stream-sink.js";
import { McpReloadTracker } from "../../../mcp/mcp-reload-tracker.js";
import { AgentManager } from "../../agent-manager.js";
import { AgentService } from "../../agent-service.js";
import { SessionOperationsService } from "../../session-operations.js";
import { startIdleSessionReaper } from "../../idle-session-reaper.js";
import { SlashCommandOperationsService } from "../../slash-command-operations.js";
import { PiAgentClient } from "./agent.js";
import { createProcessTransport } from "./rpc-transport.js";

// This is a real Pi extension lifecycle gate, not an invented RPC response. It holds ctx.reload
// after session_shutdown; Pi continues accepting other RPCs during that wait (the defect in 16).
const GATE_EXTENSION = `
import { existsSync, writeFileSync } from 'node:fs';
export default function(pi) {
  pi.on('session_shutdown', async (event) => {
    if (event.reason !== 'reload' || !existsSync(process.env.REVIEW_GATE)) return;
    writeFileSync(process.env.REVIEW_GATE + '.ready', 'ready');
    while (existsSync(process.env.REVIEW_GATE)) await new Promise(r => setTimeout(r, 10));
  });
}`;

const MCP_SERVER = `
import { appendFileSync } from 'node:fs';
appendFileSync(process.argv[2], process.pid + '\\n');
let buf = '';
process.stdin.on('data', chunk => {
  buf += chunk;
  let end;
  while ((end = buf.indexOf('\\n')) >= 0) {
    const line = buf.slice(0, end); buf = buf.slice(end + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.id === undefined) continue;
    const result = msg.method === 'initialize'
      ? {protocolVersion:'2025-11-25', capabilities:{tools:{}}, serverInfo:{name:'review',version:'1'}}
      : msg.method === 'tools/list' ? {tools:[]} : {};
    process.stdout.write(JSON.stringify({jsonrpc:'2.0', id:msg.id, result}) + '\\n');
  }
});`;

const delay = () => new Promise((resolve) => setTimeout(resolve, 50));
const alive = async (pid: number): Promise<boolean> => {
  // A zombie is no longer a running server (container PID 1 may not reap orphans).
  const stat = await readFile(`/proc/${pid}/stat`, "utf8").catch(() => "");
  return stat !== "" && !stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z ");
};

async function ready(gate: string) {
  await vi.waitFor(async () => expect(await readFile(gate + ".ready", "utf8")).toBe("ready"), {
    timeout: 10000,
  });
}

describe.skipIf(process.platform !== "linux")(
  "MCP review against bundled Pi (no model key)",
  () => {
    let root: string;
    let configPath: string;
    let manager: AgentManager;
    let tracker: McpReloadTracker;
    let service: AgentService;
    let ops: SessionOperationsService;
    let slash: SlashCommandOperationsService;
    let client: PiAgentClient;
    const piPids = new Map<string, number>();
    let provider: Server;
    let providerCalls: number;
    let providerPrompts: string[];
    const gates: string[] = [];

    beforeEach(async () => {
      root = await mkdtemp(join(tmpdir(), "mcp-review-pi-"));
      const agentDir = join(root, "agent");
      await mkdir(agentDir);
      configPath = join(agentDir, "mcp.json");
      providerCalls = 0;
      providerPrompts = [];
      provider = createServer(async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const part of req) chunks.push(part as Buffer);
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        providerPrompts.push(JSON.stringify(body.messages));
        providerCalls++;
        res.writeHead(200, { "content-type": "text/event-stream" });
        for (const [delta, finish_reason] of [
          [{ role: "assistant", content: "ok" }, null],
          [{}, "stop"],
        ]) {
          res.write(
            `data: ${JSON.stringify({ id: "review", object: "chat.completion.chunk", created: 0, model: "review", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
          );
        }
        res.end("data: [DONE]\n\n");
      });
      await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
      await writeFile(
        join(agentDir, "models.json"),
        JSON.stringify({
          providers: {
            review: {
              baseUrl: `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`,
              api: "openai-completions",
              apiKey: "local-test-only",
              models: [
                {
                  id: "review",
                  name: "Review",
                  reasoning: false,
                  input: ["text"],
                  contextWindow: 60000,
                  maxTokens: 1000,
                  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
                },
              ],
            },
          },
        }),
      );
      await writeFile(
        join(agentDir, "settings.json"),
        JSON.stringify({
          defaultProvider: "review",
          defaultModel: "review",
          retry: { enabled: false },
        }),
      );
      await writeFile(join(root, "gate.ts"), GATE_EXTENSION);
      await writeFile(join(root, "server.mjs"), MCP_SERVER);
      await config(0);
      const command = piCommand(["--mode", "rpc", "--offline", "-ns", "-nc"]);
      if (!command) throw new Error("bundled Pi unavailable");
      client = new PiAgentClient({
        command,
        transportFactory: (args) => {
          const transport = createProcessTransport(args);
          if (args.env.REVIEW_GATE && transport.pid)
            piPids.set(args.env.REVIEW_GATE, transport.pid);
          return transport;
        },
        env: {
          HOME: root,
          PI_CODING_AGENT_DIR: agentDir,
          PI_CODING_AGENT_SESSION_DIR: join(root, "sessions"),
          PI_OFFLINE: "1",
        },
        enabledStdioEntries: async () => {
          const doc = JSON.parse(await readFile(configPath, "utf8"));
          return Object.entries(doc.mcpServers).map(([name, value]) => ({
            name,
            ...(value as { command: string; args: string[] }),
          }));
        },
        builtinExtensions: [
          fileURLToPath(new URL("./builtin-extensions/maintenance.ts", import.meta.url)),
          join(root, "gate.ts"),
        ],
      });
      manager = new AgentManager({
        home: root,
        saveAgent: async () => {},
        deleteAgent: async () => true,
        loadAllAgents: async () => [],
      });
      tracker = new McpReloadTracker({
        configPath,
        idleSessions: () =>
          manager
            .listAll()
            .flatMap((m) =>
              m.session && !manager.isClaimed(m.record.id) && !manager.isSpawning(m.record.id)
                ? [m.session]
                : [],
            ),
      });
      const deps = {
        manager,
        resolveClient: () => client,
        streams: noStreams(),
        broadcast: () => {},
        mcpReload: tracker,
      };
      service = new AgentService(deps);
      ops = new SessionOperationsService({ ...deps, service });
      slash = new SlashCommandOperationsService({ ...deps, service });
    });

    async function config(generation: number) {
      await writeFile(
        configPath,
        JSON.stringify({
          description: "x".repeat(generation),
          mcpServers: {
            review: {
              command: process.execPath,
              args: [join(root, "server.mjs"), join(root, "pids")],
            },
          },
        }),
      );
    }
    async function pids(): Promise<number[]> {
      return (await readFile(join(root, "pids"), "utf8").catch(() => ""))
        .trim()
        .split("\n")
        .filter(Boolean)
        .map(Number);
    }
    async function running(): Promise<number[]> {
      const all = await pids();
      return (
        await Promise.all(all.map(async (pid) => ((await alive(pid)) ? pid : undefined)))
      ).filter((pid): pid is number => pid !== undefined);
    }
    async function create(gated = false) {
      const gate = join(root, `gate-${gates.length}`);
      gates.push(gate);
      if (gated) await writeFile(gate, "hold");
      const fp = await tracker.beforeSpawn();
      const session = await client.createSession(
        { provider: "pi", cwd: root },
        { env: { REVIEW_GATE: gate } },
      );
      tracker.markApplied(session, fp);
      const id = session.id;
      const now = new Date().toISOString();
      await manager.add({
        id,
        provider: "pi",
        cwd: root,
        createdAt: now,
        updatedAt: now,
        labels: {},
        lastStatus: "idle",
      });
      manager.attachSession(id, session);
      await session.run("seed the session");
      providerCalls = 0;
      await service.recorded(id);
      await vi.waitFor(() => expect(manager.isClaimed(id)).toBe(false));
      await manager.persistSessionHandle(id);
      return { id, session, gate };
    }

    afterEach(async () => {
      for (const gate of gates.splice(0)) await rm(gate, { force: true });
      await manager?.closeAll();
      piPids.clear();
      // A regression may have made an orphan during a failed test. Kill it too, then prove no server
      // survives; don't rely only on closing the Pi parent (finding 20).
      for (const pid of await running()) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          /* exited */
        }
      }
      await vi.waitFor(async () => expect(await running()).toEqual([]));
      provider?.closeAllConnections();
      await new Promise<void>((resolve) => provider.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    });

    it.each([false, true])(
      "the idle reaper closes real Pi with npx options and redacted credentials=%s (4)",
      async (expanded) => {
        await writeFile(
          configPath,
          JSON.stringify({
            mcpServers: {
              review: {
                command: "npx",
                args: [
                  "-y",
                  ...(expanded
                    ? ["--quiet", "--prefer-offline", "--registry=http://127.0.0.1:1"]
                    : []),
                  process.execPath,
                  join(root, "server.mjs"),
                  join(root, "pids"),
                  ...(expanded
                    ? [
                        "postgresql://user:pw@localhost/db",
                        "--header",
                        "Authorization: Bearer 12345678-1234-1234-1234-123456789abc",
                      ]
                    : []),
                ],
              },
            },
          }),
        );
        const { id, session } = await create();
        await vi.waitFor(async () => expect(await running()).toHaveLength(1), { timeout: 10000 });
        expect(await session.hasBlockingChildProcesses?.()).toBe(false);
        const reaper = startIdleSessionReaper({
          manager,
          idleTimeoutMinutes: 1,
          hasPendingUi: () => false,
          now: () => Date.now() + 120000,
          schedule: () => () => {},
        })!;
        try {
          await reaper.sweep();
          expect(manager.get(id)?.session).toBeNull();
          expect(manager.get(id)?.record.lastStatus).toBe("idle");
          await vi.waitFor(async () => expect(await running()).toEqual([]));
        } finally {
          reaper.stop();
        }
      },
      20000,
    );

    it.each(["new", "switch", "clone"] as const)(
      "%s during ctx.reload leaves exactly one MCP server (16)",
      async (operation) => {
        const { id, gate, session } = await create(true);
        await vi.waitFor(async () => expect(await running()).toHaveLength(1));
        const path = session.describePersistence()!.nativeHandle;
        await config(1);
        const sweep = tracker.reloadIdleAgents();
        await ready(gate);
        const request =
          operation === "new"
            ? slash.handleNewSession({ agentId: id }, () => [])
            : operation === "switch"
              ? slash.handleSwitchSession({ agentId: id, sessionPath: path }, () => [])
              : slash.handleClone({ agentId: id }, () => []);
        try {
          await delay();
        } finally {
          await rm(gate);
          await Promise.all([request, sweep]);
        }
        // Original start, reload and replacement must all have actually spawned their servers
        // before counting survivors (MCP startup is asynchronous even after Pi's handled ack).
        await vi.waitFor(async () => expect(await pids()).toHaveLength(3));
        await vi.waitFor(async () => expect(await running()).toHaveLength(1));
        await delay();
        expect(await running()).toHaveLength(1);
      },
      20000,
    );

    it.each(["stop", "archive", "delete"] as const)(
      "%s while reload waits never reaches the real provider (5, 6)",
      async (action) => {
        const { id, gate } = await create(true);
        await config(1);
        const sweep = tracker.reloadIdleAgents();
        await ready(gate);
        await agentCalls(service).send({ agentId: id, prompt: "must never reach provider" });
        await delay();
        try {
          if (action === "stop") await ops.handleInterrupt({ agentId: id }, () => []);
          else if (action === "archive") await manager.archiveAgent(id);
          else await manager.deleteAgent(id);
          await vi.waitFor(() => expect(manager.isClaimed(id)).toBe(false));
          expect(providerCalls).toBe(0);
        } finally {
          await rm(gate, { force: true });
          await sweep;
          await service.turnSettled(id);
        }
        expect(providerCalls).toBe(0);
      },
      20000,
    );

    it.each([
      ["new", "stop"],
      ["switch", "stop"],
      ["clone", "stop"],
      ["new", "timeout"],
      ["switch", "timeout"],
      ["clone", "timeout"],
    ] as const)(
      "%s %s during a stuck real Pi reload never executes later (B)",
      async (operation, action) => {
        const { id, session, gate } = await create(true);
        const path = session.describePersistence()!.nativeHandle;
        const method =
          operation === "new" ? "newSession" : operation === "switch" ? "switchSession" : "clone";
        const replacement = vi.spyOn(session, method);
        await config(1);
        const sweep = tracker.reloadIdleAgents();
        await ready(gate);
        const started = Date.now();
        let failure: unknown;
        const request = (
          operation === "new"
            ? slash.handleNewSession({ agentId: id }, () => [])
            : operation === "switch"
              ? slash.handleSwitchSession({ agentId: id, sessionPath: path }, () => [])
              : slash.handleClone({ agentId: id }, () => [])
        ).catch((error) => {
          failure = error;
        });
        try {
          await delay();
          expect(manager.isClaimed(id)).toBe(true);
          if (action === "stop")
            expect(await ops.handleInterrupt({ agentId: id }, () => [])).toMatchObject({
              ok: true,
            });
          await request;
          expect(Date.now() - started).toBeLessThan(30000);
          expect(failure).toMatchObject({
            message: expect.stringMatching(
              action === "stop" ? /cancel.*Stop/i : /timed out.*reload/i,
            ),
          });
          expect(manager.isClaimed(id)).toBe(false);
          expect(replacement).not.toHaveBeenCalled();
          // Prove acceptance while the actual Pi reload is still gated, then cancel that prompt.
          await agentCalls(service).send({
            agentId: id,
            prompt: "accepted after failed session operation",
          });
          expect(await ops.handleInterrupt({ agentId: id }, () => [])).toMatchObject({ ok: true });
          await service.turnSettled(id);
          expect(providerCalls).toBe(0);
        } finally {
          await rm(gate, { force: true });
          await sweep;
          await request;
        }
        expect(replacement).not.toHaveBeenCalled();
        await agentCalls(service).sendSettled({ agentId: id, prompt: "next prompt works" });
        expect(providerCalls).toBe(1);
        expect(manager.get(id)?.record.lastStatus).toBe("idle");
        await vi.waitFor(async () => expect(await running()).toHaveLength(1));
      },
      30000,
    );

    it.each(["SIGKILL", "SIGTERM"] as const)(
      "a Pi crash (%s) during reload is a failure, not a user cancel",
      async (signal) => {
        const { id, gate } = await create(true);
        await config(1);
        const sweep = tracker.reloadIdleAgents();
        await ready(gate);
        await agentCalls(service).send({ agentId: id, prompt: "waiting when Pi dies" });
        await delay();
        process.kill(piPids.get(gate)!, signal);
        await sweep;
        await service.turnSettled(id);
        expect(providerCalls).toBe(0);
        expect(manager.isClaimed(id)).toBe(false);
        expect(manager.get(id)?.session).toBeNull();
        expect(manager.get(id)?.record.lastStatus).toBe("error");
        const rows = manager.timelines.get(id)!.allRows();
        expect(rows.at(-1)?.event).toMatchObject({
          kind: "turn_failed",
          error: expect.stringMatching(signal === "SIGKILL" ? /SIGKILL/ : /SIGTERM|code 143/),
        });
        expect(rows.filter((row) => row.event.kind === "turn_canceled")).toHaveLength(0);
      },
      20000,
    );

    it("two unresponsive Pi reloads do not delay another Pi's prompt (7)", async () => {
      const a = await create(true);
      const b = await create(true);
      const healthy = await create();
      await config(1);
      const sweep = tracker.reloadIdleAgents();
      await Promise.all([ready(a.gate), ready(b.gate)]);
      try {
        await agentCalls(service).send({
          agentId: healthy.id,
          prompt: "healthy foreground prompt",
        });
        await vi.waitFor(
          () =>
            expect(
              providerPrompts.some((prompt) => prompt.includes("healthy foreground prompt")),
            ).toBe(true),
          { timeout: 2000 },
        );
        await service.turnSettled(healthy.id);
      } finally {
        await Promise.all([rm(a.gate), rm(b.gate)]);
        await sweep;
      }
    }, 30000);

    it("an imported real Pi applies the first subsequent config edit (8)", async () => {
      const source = await create();
      const path = source.session.describePersistence()!.nativeHandle;
      const imported = (await ops.handleImport(
        { provider: "pi", cwd: root, providerHandleId: path },
        () => [],
      )) as { agentId: string };
      const pi = manager.get(imported.agentId)!.session!;
      const reload = vi.spyOn(pi, "reloadResources");
      await writeFile(configPath, JSON.stringify({ mcpServers: {} }));
      await agentCalls(service).sendSettled({
        agentId: imported.agentId,
        prompt: "hello after import",
      });
      expect(reload).toHaveBeenCalledOnce();
      expect(providerCalls).toBe(1);
      // The source still has its server; the imported runtime has actually removed its own.
      await vi.waitFor(async () => expect(await running()).toHaveLength(1));
    }, 20000);

    it("a joining prompt observes a second real config edit, not the older reload (17)", async () => {
      const { id, session } = await create();
      const firstRead = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      const realReload = session.reloadResources.bind(session);
      let first = true;
      // Keep the tracker in flight after the real Pi has finished reading the older file.
      // No fake MCP state: the assertion below observes the processes Pi actually starts/stops.
      const reload = vi.spyOn(session, "reloadResources").mockImplementation(async () => {
        const ok = await realReload();
        if (first) {
          first = false;
          firstRead.resolve();
          await release.promise;
        }
        return ok;
      });
      await config(1);
      const sweep = tracker.reloadIdleAgents();
      try {
        await firstRead.promise;
        await vi.waitFor(async () => expect(await running()).toHaveLength(1));
        await writeFile(configPath, JSON.stringify({ mcpServers: {} }));
        await agentCalls(service).send({ agentId: id, prompt: "hello after both edits" });
        await delay();
      } finally {
        release.resolve();
        await sweep;
        await service.turnSettled(id);
      }
      expect(reload).toHaveBeenCalledTimes(2);
      expect(providerCalls).toBe(1);
      expect(await running()).toEqual([]);
    }, 20000);
  },
);
