import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  type DaemonClient,
  EXTENSION_PACKS_SYNC_TIMEOUT_MS,
  type Transport,
} from "@av-pi-studio/client";
import type {
  ExtensionPackInfo,
  ExtensionPacksListResponse,
  ExtensionPacksSetResponse,
} from "@av-pi-studio/protocol";

import {
  buildEntryRows,
  exitCodeForSetResponse,
  listExtensions,
  listExtensionsLocal,
  renderExtensionsList,
  renderSyncReport,
  selectExtensions,
  syncExtensions,
} from "./extensions-commands.js";
import { type CliContext, EXIT_ERROR, EXIT_OK } from "./cli-core.js";
import { connectDaemon } from "./connection.js";

/**
 * A realistic curated `ExtensionPackInfo[]` fixture, matching the real wire shape
 * (`packages/protocol/src/messages.ts`) — the three `core` entries, one already failed. The source
 * list mirrors `CURATED_PACKS.core` on purpose: the `listExtensionsLocal` test below renders this
 * fixture through the shared renderer and compares it to output computed from the real manifest,
 * so a manifest edit must be reflected here too.
 */
const CORE_ADDED_IN: Record<string, string> = {
  "npm:@juicesharp/rpiv-todo": "0.0.73",
  "npm:pi-web-access": "0.0.73",
  "npm:@juicesharp/rpiv-ask-user-question": "0.0.93",
};

function packsFixture(opts: { failWebAccess?: boolean } = {}): ExtensionPackInfo[] {
  const names = Object.keys(CORE_ADDED_IN);
  return [
    {
      id: "core",
      title: "Baseline",
      description: "Recommended for everyone",
      packages: names.map((source) => {
        const identity = source.replace(/^npm:/, "");
        const failed = Boolean(opts.failWebAccess) && source.includes("pi-web-access");
        return {
          source,
          identity,
          addedIn: CORE_ADDED_IN[source]!,
          status: failed ? "failed" : "installed",
          ...(failed
            ? {
                lastError: {
                  at: "2026-08-13T00:00:00.000Z",
                  attempts: 2,
                  reason: "not_found",
                  message: "npm error 404 Not Found\nmore detail on a second line",
                },
              }
            : {}),
        };
      }),
    },
  ];
}

// ─── Scripted fake daemon transport (flat extension_packs_* fields — the real wire shape) ──

interface FakeOptions {
  features?: Record<string, boolean>;
  listResponse?: Record<string, unknown>;
  setResponse?: (msg: Record<string, unknown>) => Record<string, unknown>;
}

function makeFakeDaemon(options: FakeOptions = {}): {
  transport: Transport;
  requests: Array<{ type: string; msg: Record<string, unknown> }>;
} {
  const requests: Array<{ type: string; msg: Record<string, unknown> }> = [];
  let open = false;
  const transport: Transport = {
    onMessage: null,
    onClose: null,
    onError: null,
    get isOpen() {
      return open;
    },
    connect: () => {
      open = true;
      return Promise.resolve();
    },
    sendText: (data) => {
      const parsed = JSON.parse(data) as Record<string, unknown>;
      if (parsed.type === "hello") {
        queueMicrotask(() =>
          transport.onMessage?.(
            JSON.stringify({
              type: "status",
              payload: {
                status: "server_info",
                serverId: "s",
                capabilities: {},
                features: options.features ?? { extensionPacks: true },
              },
            }),
          ),
        );
        return;
      }
      if (parsed.type !== "session") return;
      const msg = parsed.message as Record<string, unknown>;
      const reqType = msg.type as string;
      const requestId = msg.requestId as string;
      requests.push({ type: reqType, msg });

      let reply: Record<string, unknown>;
      if (reqType === "extension_packs_list_request") {
        reply = {
          type: "extension_packs_list_response",
          requestId,
          autoSync: true,
          selected: [],
          packs: packsFixture(),
          ...options.listResponse,
        };
      } else if (reqType === "extension_packs_set_request") {
        reply = options.setResponse
          ? { type: "extension_packs_set_response", requestId, ...options.setResponse(msg) }
          : {
              type: "extension_packs_set_response",
              requestId,
              autoSync: true,
              selected: (msg.packs as string[] | undefined) ?? [],
              packs: packsFixture(),
              ok: true,
              report: {
                at: "2026-08-13T00:00:00.000Z",
                outcome: "ok",
                installed: packsFixture()[0]!.packages.map((p) => p.source),
                failures: [],
              },
            };
      } else {
        reply = { type: `${reqType}_response`, requestId };
      }
      queueMicrotask(() =>
        transport.onMessage?.(JSON.stringify({ type: "session", message: reply })),
      );
    },
    sendBinary: () => {},
    close: () => {
      open = false;
    },
  };
  return { transport, requests };
}

async function connectedClient(
  transport: Transport,
): Promise<{ client: DaemonClient; ctx: CliContext; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const ctx: CliContext = {
    connect: (opts) => connectDaemon(opts),
    sink: { write: (l) => out.push(l), error: (l) => err.push(l) },
    rpcTimeoutMs: 500,
    connectOverrides: { transport, clientId: "cli-test" },
  };
  const { client } = await connectDaemon({ ...connectOptsFrom(ctx) });
  return { client, ctx, out, err };
}

function connectOptsFrom(ctx: CliContext) {
  return {
    url: "ws://mock/ws",
    clientId: ctx.connectOverrides?.clientId ?? "cli-test",
    clientType: "cli" as const,
    transport: ctx.connectOverrides?.transport,
  };
}

// ─── Pure rendering helpers ───────────────────────────────────────────────────────

describe("buildEntryRows", () => {
  it("one row per curated entry; failed row carries reason, truncated message, and attempts when > 1", () => {
    const rows = buildEntryRows(packsFixture({ failWebAccess: true }), []);
    expect(rows).toHaveLength(3);
    const failedRow = rows.find((r) => r.source === "npm:pi-web-access");
    expect(failedRow?.status).toBe("failed");
    expect(failedRow?.reason).toBe("not_found");
    expect(failedRow?.message).toBe("npm error 404 Not Found"); // first line only
    expect(failedRow?.attempts).toBe(2);
    const okRow = rows.find((r) => r.source === "npm:@juicesharp/rpiv-todo");
    expect(okRow?.status).toBe("installed");
    expect(okRow?.reason).toBeUndefined();
    expect(okRow?.attempts).toBeUndefined();
  });

  it("omits attempts when exactly 1 (not worth a column)", () => {
    const packs = packsFixture({ failWebAccess: true });
    const failingEntry = packs[0]?.packages.find((p) => p.lastError);
    if (failingEntry?.lastError) failingEntry.lastError.attempts = 1;
    const rows = buildEntryRows(packs, []);
    expect(rows.find((r) => r.status === "failed")?.attempts).toBeUndefined();
  });

  it("marks an unselected pack '(off)' and words not_selected / left_installed; core and selected packs are unmarked", () => {
    const packs: ExtensionPackInfo[] = [
      ...packsFixture(),
      {
        id: "science",
        title: "Science",
        description: "Science tools",
        packages: [
          {
            source: "git:github.com/avatsaev/pi-molagent",
            identity: "github.com/avatsaev/pi-molagent",
            addedIn: "0.0.130",
            status: "not_selected",
          },
          {
            source: "npm:left-behind",
            identity: "left-behind",
            addedIn: "0.0.130",
            status: "left_installed",
          },
        ],
      },
    ];
    const off = buildEntryRows(packs, []).filter((r) => r.pack.startsWith("science"));
    expect(off.map((r) => [r.pack, r.status])).toEqual([
      ["science (off)", "off"],
      ["science (off)", "still installed"],
    ]);
    expect(buildEntryRows(packs, []).find((r) => r.pack.startsWith("core"))?.pack).toBe("core");

    const on = buildEntryRows(packs, ["science"]).filter((r) => r.pack.startsWith("science"));
    expect(on.map((r) => r.pack)).toEqual(["science", "science"]);
  });
});

describe("renderSyncReport", () => {
  it("ok sync: installed count only, no failure lines, no retry footer", () => {
    const lines = renderSyncReport({ installed: ["a", "b"], failures: [] });
    expect(lines).toEqual(["installed 2 of 2 recommended extensions"]);
  });

  it("partial sync: one line per failure (source, pack, reason, message-first-line) plus the retry footer", () => {
    const lines = renderSyncReport({
      installed: ["a"],
      failures: [
        { source: "npm:pi-web-access", pack: "core", reason: "not_found", message: "404\nmore" },
      ],
    });
    expect(lines[0]).toBe("installed 1 of 2 recommended extensions");
    expect(lines[1]).toBe("✗ npm:pi-web-access (core): not_found — 404");
    expect(lines[2]).toContain("pi-studio extensions sync");
  });

  it("removed entry: `removed N` line, no installed line when nothing was installed", () => {
    const lines = renderSyncReport({
      installed: [],
      removed: ["git:github.com/avatsaev/pi-molagent"],
      failures: [],
    });
    expect(lines).toEqual(["removed 1"]);
  });

  it("kept entry: names source and pack with 'changed by you'", () => {
    const lines = renderSyncReport({
      installed: [],
      kept: [{ source: "git:github.com/avatsaev/pi-molagent", pack: "science" }],
      failures: [],
    });
    expect(lines).toEqual(["kept git:github.com/avatsaev/pi-molagent (science): changed by you"]);
  });

  it("failed remove: prefixed by the action, not counted as an install, no install-retry footer", () => {
    const lines = renderSyncReport({
      installed: ["a"],
      failures: [
        {
          source: "git:github.com/avatsaev/pi-molagent",
          pack: "science",
          action: "remove",
          reason: "timeout",
          message: "pi remove timed out\nmore",
        },
      ],
    });
    expect(lines).toEqual([
      "installed 1 of 1 recommended extensions",
      "✗ remove git:github.com/avatsaev/pi-molagent (science): timeout — pi remove timed out",
    ]);
  });

  it("failed install with action: install keeps the unprefixed line and the retry footer", () => {
    const lines = renderSyncReport({
      installed: [],
      failures: [
        { source: "npm:x", pack: "core", action: "install", reason: "not_found", message: "404" },
      ],
    });
    expect(lines[0]).toBe("installed 0 of 1 recommended extensions");
    expect(lines[1]).toBe("✗ npm:x (core): not_found — 404");
    expect(lines[2]).toContain("pi-studio extensions sync");
  });
});

function setResponseFixture(patch: Partial<ExtensionPacksSetResponse>): ExtensionPacksSetResponse {
  return {
    type: "extension_packs_set_response",
    requestId: "r",
    autoSync: true,
    selected: [],
    packs: [],
    ok: true,
    ...patch,
  };
}

describe("exitCodeForSetResponse", () => {
  it("ok/noop ⇒ 0; partial/failed/skipped ⇒ EXIT_ERROR; ok:false ⇒ EXIT_ERROR", () => {
    for (const outcome of ["ok", "noop"]) {
      const res = setResponseFixture({
        report: { at: "2026-08-13T00:00:00.000Z", outcome, installed: [], failures: [] },
      });
      expect(exitCodeForSetResponse(res)).toBe(EXIT_OK);
    }
    for (const outcome of ["partial", "failed", "skipped"]) {
      const res = setResponseFixture({
        report: { at: "2026-08-13T00:00:00.000Z", outcome, installed: [], failures: [] },
      });
      expect(exitCodeForSetResponse(res)).toBe(EXIT_ERROR);
    }
    expect(exitCodeForSetResponse(setResponseFixture({ ok: false, error: "nope" }))).toBe(
      EXIT_ERROR,
    );
  });

  it("a failed remove (outcome partial) exits EXIT_ERROR; removed and kept entries alone do not change the mapping", () => {
    const failedRemove = setResponseFixture({
      report: {
        at: "2026-08-13T00:00:00.000Z",
        outcome: "partial",
        installed: [],
        removed: [],
        failures: [
          {
            identity: "github.com/avatsaev/pi-molagent",
            source: "git:github.com/avatsaev/pi-molagent",
            pack: "science",
            action: "remove",
            reason: "timeout",
            message: "timed out",
          },
        ],
      },
    });
    expect(exitCodeForSetResponse(failedRemove)).toBe(EXIT_ERROR);
    const removedAndKept = setResponseFixture({
      report: {
        at: "2026-08-13T00:00:00.000Z",
        outcome: "ok",
        installed: [],
        removed: ["git:github.com/avatsaev/pi-molagent"],
        kept: [{ identity: "x", source: "npm:x", pack: "science" }],
        failures: [],
      },
    });
    expect(exitCodeForSetResponse(removedAndKept)).toBe(EXIT_OK);
  });
});

// ─── extensions list (daemon path) ─────────────────────────────────────────────────

describe("listExtensions", () => {
  it("renders a table with one row per curated entry, correct statuses; failed row shows reason/message/attempts", async () => {
    const { transport } = makeFakeDaemon({
      listResponse: { packs: packsFixture({ failWebAccess: true }) },
    });
    const { client, ctx, out } = await connectedClient(transport);
    const code = await listExtensions(client, ctx, {});
    expect(code).toBe(EXIT_OK);
    const table = out.join("\n");
    expect(table).toContain("npm:pi-web-access");
    expect(table).toContain("failed");
    expect(table).toContain("not_found");
    client.close();
  });

  it("--json emits the raw payload", async () => {
    const { transport } = makeFakeDaemon();
    const { client, ctx, out } = await connectedClient(transport);
    await listExtensions(client, ctx, { json: true });
    const parsed = JSON.parse(out[0]!) as { autoSync: boolean; packs: unknown[] };
    expect(parsed.autoSync).toBe(true);
    expect(parsed.packs).toHaveLength(1);
    client.close();
  });

  it("missing extensionPacks server feature ⇒ actionable message, EXIT_ERROR, no request attempted", async () => {
    const { transport, requests } = makeFakeDaemon({ features: {} });
    const { client, ctx, err } = await connectedClient(transport);
    const code = await listExtensions(client, ctx, {});
    expect(code).toBe(EXIT_ERROR);
    expect(err[0]).toContain("update the host");
    expect(requests).toHaveLength(0);
    client.close();
  });
});

// ─── extensions select / sync ───────────────────────────────────────────────────────

describe("selectExtensions / syncExtensions", () => {
  it("select sends extension_packs_set_request WITH packs and the SDK's sync timeout", async () => {
    const { transport, requests } = makeFakeDaemon();
    const { client, ctx } = await connectedClient(transport);
    const spy = vi.spyOn(client, "request");
    await selectExtensions(client, ctx, ["core"], {});
    expect(requests[0]).toEqual({
      type: "extension_packs_set_request",
      msg: expect.objectContaining({ packs: ["core"] }),
    });
    expect(spy).toHaveBeenCalledWith(
      "extension_packs_set_request",
      { packs: ["core"] },
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    );
    client.close();
  });

  it("sync sends extension_packs_set_request WITHOUT packs, same timeout, never writes the selection", async () => {
    const { transport, requests } = makeFakeDaemon();
    const { client, ctx } = await connectedClient(transport);
    const spy = vi.spyOn(client, "request");
    await syncExtensions(client, ctx, {});
    expect(requests[0]!.msg).not.toHaveProperty("packs");
    expect(spy).toHaveBeenCalledWith(
      "extension_packs_set_request",
      {},
      EXTENSION_PACKS_SYNC_TIMEOUT_MS,
    );
    client.close();
  });

  it("an ok sync prints the installed count; exit 0", async () => {
    const { transport } = makeFakeDaemon();
    const { client, ctx, out } = await connectedClient(transport);
    const code = await syncExtensions(client, ctx, {});
    expect(code).toBe(EXIT_OK);
    expect(out[0]).toContain("installed 3 of 3 recommended extensions");
    client.close();
  });

  it("a partial sync prints one line per failure plus the retry footer; exit EXIT_ERROR", async () => {
    const { transport } = makeFakeDaemon({
      setResponse: (msg) => ({
        autoSync: true,
        selected: (msg.packs as string[] | undefined) ?? [],
        packs: packsFixture({ failWebAccess: true }),
        ok: true,
        report: {
          at: "2026-08-13T00:00:00.000Z",
          outcome: "partial",
          installed: ["a", "b", "c", "d"],
          failures: [
            {
              identity: "pi-web-access",
              source: "npm:pi-web-access",
              pack: "core",
              reason: "not_found",
              message: "npm error 404 Not Found",
            },
          ],
        },
      }),
    });
    const { client, ctx, out } = await connectedClient(transport);
    const code = await syncExtensions(client, ctx, {});
    expect(code).toBe(EXIT_ERROR);
    const text = out.join("\n");
    expect(text).toContain("✗ npm:pi-web-access (core): not_found — npm error 404 Not Found");
    expect(text).toContain("retried automatically");
    client.close();
  });

  it("ok:false (unknown slug) ⇒ prints the daemon's error and exits EXIT_ERROR; no success line", async () => {
    const { transport } = makeFakeDaemon({
      setResponse: () => ({
        autoSync: true,
        selected: [],
        packs: packsFixture(),
        ok: false,
        error: "unknown pack: bogus",
      }),
    });
    const { client, ctx, out, err } = await connectedClient(transport);
    const code = await selectExtensions(client, ctx, ["bogus"], {});
    expect(code).toBe(EXIT_ERROR);
    expect(err[0]).toBe("unknown pack: bogus");
    expect(out.join("")).not.toContain("installed");
    client.close();
  });

  it("dropping a pack prints removed, kept and a failed remove (prefixed), and exits EXIT_ERROR on the failure", async () => {
    const { transport } = makeFakeDaemon({
      setResponse: () => ({
        autoSync: true,
        selected: [],
        packs: packsFixture(),
        ok: true,
        report: {
          at: "2026-08-13T00:00:00.000Z",
          outcome: "partial",
          installed: [],
          removed: ["git:github.com/avatsaev/pi-molagent"],
          kept: [{ identity: "kept-one", source: "npm:kept-one", pack: "science" }],
          failures: [
            {
              identity: "stuck-one",
              source: "npm:stuck-one",
              pack: "science",
              action: "remove",
              reason: "timeout",
              message: "pi remove timed out",
            },
          ],
        },
      }),
    });
    const { client, ctx, out } = await connectedClient(transport);
    const code = await selectExtensions(client, ctx, [], {});
    expect(code).toBe(EXIT_ERROR);
    expect(out[0]!.split("\n")).toEqual([
      "removed 1",
      "kept npm:kept-one (science): changed by you",
      "✗ remove npm:stuck-one (science): timeout — pi remove timed out",
    ]);
    client.close();
  });

  it("missing extensionPacks feature ⇒ actionable message, EXIT_ERROR, no request attempted", async () => {
    const { transport, requests } = makeFakeDaemon({ features: {} });
    const { client, ctx, err } = await connectedClient(transport);
    const code = await syncExtensions(client, ctx, {});
    expect(code).toBe(EXIT_ERROR);
    expect(err[0]).toContain("update the host");
    expect(requests).toHaveLength(0);
    client.close();
  });
});

// ─── extensions list --local ────────────────────────────────────────────────────────

async function tempHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "pi-studio-cli-ext-"));
}

describe("listExtensionsLocal", () => {
  it("works with no daemon running, honours --pi-home, prints the table, and writes nothing", async () => {
    const home = await tempHome();
    const piHome = join(home, "custom-pihome");
    const piHomeAgentDir = join(piHome, "agent");
    await mkdir(piHomeAgentDir, { recursive: true });
    await writeFile(
      join(piHomeAgentDir, "settings.json"),
      JSON.stringify({ packages: [] }),
      "utf8",
    );

    const out: string[] = [];
    const ctx: CliContext = {
      connect: () => {
        throw new Error("must never connect a daemon for --local");
      },
      sink: { write: (l) => out.push(l), error: () => {} },
      connectOverrides: { home },
    };

    const beforeSettings = await readFile(join(piHomeAgentDir, "settings.json"), "utf8");
    const beforeDirEntries = readdirSync(home).toSorted();

    const code = await listExtensionsLocal(ctx, { piHome });
    expect(code).toBe(EXIT_OK);
    expect(out[0]).toContain("core");
    expect(out[0]).toContain("pending"); // fresh state, nothing offered yet ⇒ pending

    const afterSettings = await readFile(join(piHomeAgentDir, "settings.json"), "utf8");
    expect(afterSettings).toBe(beforeSettings);
    expect(readdirSync(home).toSorted()).toEqual(beforeDirEntries); // no extensions-state.json created
  });

  it("output equals renderExtensionsList(payload) — the exact function the daemon path also calls, so the two can never render different tables for the same data", async () => {
    const home = await tempHome();
    const piHome = join(home, "pihome");
    const piHomeAgentDir = join(piHome, "agent");
    await mkdir(piHomeAgentDir, { recursive: true });
    await writeFile(
      join(piHomeAgentDir, "settings.json"),
      JSON.stringify({ packages: ["npm:pi-web-access"] }),
      "utf8",
    );

    const localOut: string[] = [];
    const localCtx: CliContext = {
      connect: () => {
        throw new Error("no daemon for --local");
      },
      sink: { write: (l) => localOut.push(l), error: () => {} },
      connectOverrides: { home },
    };
    await listExtensionsLocal(localCtx, { piHome });

    // `npm:pi-web-access` was already present in settings.json before Pi-Studio ever "offered" it
    // — the planner reports that as `user_modified` (never installed over), matching sprint-056's
    // adopt-don't-install rule; the other four core entries are `pending` (offline environment).
    expect(localOut[0]).toContain("user_modified");
    const webAccessLine = localOut[0]!.split("\n").find((l) => l.includes("npm:pi-web-access"));
    expect(webAccessLine).toContain("user_modified");

    // Reconstruct the exact wire payload `--local` must have built (same entries, same statuses)
    // and feed it through `renderExtensionsList` directly — the identical function `listExtensions`
    // (the daemon path) calls. Equal output proves `--local` produced a correctly wire-shaped
    // payload and used the shared renderer, not a hand-rolled second table format.
    const packs = packsFixture();
    for (const p of packs[0]!.packages) {
      p.status = p.identity === "pi-web-access" ? "user_modified" : "pending";
    }
    const expected: ExtensionPacksListResponse = {
      type: "extension_packs_list_response",
      requestId: "local",
      autoSync: true,
      selected: [],
      packs: [
        ...packs,
        {
          id: "science",
          title: "Science",
          description: "Science tools",
          packages: [
            {
              source: "git:github.com/avatsaev/pi-molagent",
              identity: "github.com/avatsaev/pi-molagent",
              addedIn: "0.0.130",
              status: "not_selected",
            },
          ],
        },
      ],
    };
    expect(localOut[0]).toBe(renderExtensionsList(expected));
  });

  it("lists packs that are off: not_selected when absent from settings.json, left_installed when present", async () => {
    const home = await tempHome();
    const piHome = join(home, "pihome");
    const piHomeAgentDir = join(piHome, "agent");
    await mkdir(piHomeAgentDir, { recursive: true });
    const out: string[] = [];
    const ctx: CliContext = {
      connect: () => {
        throw new Error("no daemon for --local");
      },
      sink: { write: (l) => out.push(l), error: () => {} },
      connectOverrides: { home },
    };

    await writeFile(
      join(piHomeAgentDir, "settings.json"),
      JSON.stringify({ packages: [] }),
      "utf8",
    );
    await listExtensionsLocal(ctx, { piHome });
    const absent = out[0]!.split("\n").find((l) => l.includes("pi-molagent"));
    expect(absent).toContain("science (off)");
    expect(absent).toContain("off");
    expect(absent).not.toContain("still installed");

    await writeFile(
      join(piHomeAgentDir, "settings.json"),
      JSON.stringify({ packages: ["git:github.com/avatsaev/pi-molagent"] }),
      "utf8",
    );
    await listExtensionsLocal(ctx, { piHome });
    const present = out[1]!.split("\n").find((l) => l.includes("pi-molagent"));
    expect(present).toContain("science (off)");
    expect(present).toContain("still installed");
  });
});
