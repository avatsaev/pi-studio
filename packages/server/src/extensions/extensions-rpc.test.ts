import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  extensionPacksListResponseSchema,
  extensionPacksSetResponseSchema,
  extensionsUpdateResponseSchema,
  type ExtensionPacksListResponse,
  type ExtensionPacksSetResponse,
  type ExtensionsUpdateResponse,
} from "@av-pi-studio/protocol";
import { describe, expect, it, vi } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { silentLogger } from "../logging/logger.js";
import type { PythonStatus } from "../python/managed-python.js";
import { HandlerRegistry, routeTextFrame } from "../ws/router.js";
import type { Session } from "../ws/session.js";
import { CURATED_PACKS } from "./curated-packs.js";
import { ExtensionsService, type PythonPrerequisite } from "./extensions-service.js";
import { effectivePiHomeKey, saveExtensionsState } from "./extensions-state.js";
import { registerExtensionsHandlers } from "./extensions-rpc.js";
import { planSync } from "./sync-planner.js";
import type { InstallSpawn } from "./sync-executor.js";

/** Every core entry always succeeds — mirrors a healthy first boot, offline. */
const succeedAlways: InstallSpawn = async () => ({ exitCode: 0, stderr: "" });

/** `pi-web-access` fails with a 404; every other action succeeds. */
const failWebAccess: InstallSpawn = async ({ command }) => {
  const source = command.at(-1) as string;
  return source.includes("pi-web-access")
    ? { exitCode: 1, stderr: "npm error 404 Not Found" }
    : { exitCode: 0, stderr: "" };
};

async function tempHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "pi-studio-extensions-rpc-"));
}

async function seedSettings(piHomeKey: string, packages: unknown[]): Promise<void> {
  await mkdir(piHomeKey, { recursive: true });
  await writeFile(join(piHomeKey, "settings.json"), JSON.stringify({ packages }), "utf8");
}

function configWithPiHome(home: string): PersistedConfig {
  return persistedConfigSchema.parse({ daemon: { piHome: join(home, "pihome") } });
}

interface FakeSession {
  sent: unknown[];
  send: (env: unknown) => void;
}

function fakeSession(): FakeSession & Session {
  const sent: unknown[] = [];
  return { sent, send: (env: unknown) => sent.push(env) } as unknown as FakeSession & Session;
}

/** Boots a real `ExtensionsService` over a temp home + a registry with the extensions handlers
 *  registered — the same shape bootstrap.ts wires, minus the rest of the daemon. */
function boot(
  home: string,
  config: PersistedConfig,
  spawn?: InstallSpawn,
): { registry: HandlerRegistry; service: ExtensionsService; configPath: string } {
  const configPath = join(home, "config.json");
  const service = new ExtensionsService({
    home,
    config,
    logger: silentLogger(),
    spawn,
    configPath,
  });
  const registry = new HandlerRegistry();
  registerExtensionsHandlers(registry, { service, logger: silentLogger() });
  return { registry, service, configPath };
}

/** Dispatches one session RPC through the real router and returns the raw response message. */
async function dispatch(
  registry: HandlerRegistry,
  message: Record<string, unknown>,
): Promise<unknown> {
  const session = fakeSession();
  const requestId = message.requestId ?? "r1";
  await routeTextFrame(
    session,
    JSON.stringify({ type: "session", message: { ...message, requestId } }),
    registry,
  );
  // The envelope shape is guaranteed by `routeTextFrame`'s own contract (wraps the handler's
  // return in `{ type: "session", message }`); this is the one deserialization boundary, not a
  // per-field inline cast.
  const envelope = session.sent[0] as { type: string; message: unknown };
  return envelope?.message;
}

/** `dispatch` + validate against the real wire schema (task-001) — a response that doesn't
 *  actually satisfy the protocol contract fails the test here, not silently. */
async function rpcList(
  registry: HandlerRegistry,
  message: Record<string, unknown> = {},
): Promise<ExtensionPacksListResponse> {
  return extensionPacksListResponseSchema.parse(
    await dispatch(registry, { type: "extension_packs_list_request", ...message }),
  );
}

async function rpcSet(
  registry: HandlerRegistry,
  message: Record<string, unknown> = {},
): Promise<ExtensionPacksSetResponse> {
  return extensionPacksSetResponseSchema.parse(
    await dispatch(registry, { type: "extension_packs_set_request", ...message }),
  );
}

async function rpcUpdate(registry: HandlerRegistry): Promise<ExtensionsUpdateResponse> {
  return extensionsUpdateResponseSchema.parse(
    await dispatch(registry, { type: "extensions_update_request" }),
  );
}

describe("extension_packs_list_request", () => {
  it("on a fresh daemon: autoSync true, selected [], core (pending) and science (not_selected), syncInProgress false, lastSync absent", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry } = boot(home, config);

    const res = await rpcList(registry);
    expect(res.autoSync).toBe(true);
    expect(res.selected).toEqual([]);
    expect(res.lastSync).toBeUndefined();
    expect(res.syncInProgress).toBe(false);
    expect(res.packs.map((p) => p.id)).toEqual(["core", "science"]);
    expect(res.packs[0]?.packages).toHaveLength(3);
    expect(res.packs[1]?.packages.map((p) => [p.identity, p.status])).toEqual([
      ["github.com/avatsaev/pi-molagent", "not_selected"],
    ]);
  });

  it("an unselected pack's entry is left_installed when its identity is in settings.json", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    await seedSettings(effectivePiHomeKey(config), ["git:github.com/avatsaev/pi-molagent"]);
    const { registry } = boot(home, config);

    const res = await rpcList(registry);
    expect(res.packs[1]?.packages.map((p) => p.status)).toEqual(["left_installed"]);
  });

  it("syncInProgress is true while a sync holds the mutex, false otherwise", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    await seedSettings(effectivePiHomeKey(config), []);
    const gate = Promise.withResolvers<void>();
    const running = Promise.withResolvers<void>();
    const blocking: InstallSpawn = async () => {
      running.resolve();
      await gate.promise;
      return { exitCode: 0, stderr: "" };
    };
    const { registry, service } = boot(home, config, blocking);

    const sync = service.sync("manual");
    await running.promise;
    expect((await rpcList(registry)).syncInProgress).toBe(true);
    gate.resolve();
    await sync;
    expect((await rpcList(registry)).syncInProgress).toBe(false);
  });

  it("after a sync with a failure, reports that entry failed with lastError, and lastSync present", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry, service } = boot(home, config, failWebAccess);

    await service.sync("bootstrap");
    const res = await rpcList(registry);

    expect(res.lastSync?.outcome).toBe("partial");
    const webAccess = res.packs[0]?.packages.find((p) => p.identity === "pi-web-access");
    expect(webAccess?.status).toBe("failed");
    expect(webAccess?.lastError?.attempts).toBe(1);
    expect(webAccess?.lastError?.reason).toBe("not_found");
    expect(typeof webAccess?.lastError?.message).toBe("string");
  });

  it("redacts a failure message an earlier version stored, on its way to the client", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    await saveExtensionsState(home, {
      version: 1,
      piHomes: {
        [piHomeKey]: {
          offered: {},
          failures: {
            "pi-web-access": {
              source: "npm:pi-web-access",
              reason: "network",
              message:
                "clone https://user:hunter2-secret@git.example/r.git?token=abc123token failed",
              attempts: 2,
              at: "2026-08-12T12:00:00Z",
            },
          },
        },
      },
    });
    const { registry } = boot(home, config);

    const res = await rpcList(registry);
    const webAccess = res.packs[0]?.packages.find((p) => p.identity === "pi-web-access");
    expect(webAccess?.lastError?.message).toBe("clone https://git.example/r.git?token=*** failed");
    expect(JSON.stringify(res)).not.toContain("hunter2-secret");
    expect(JSON.stringify(res)).not.toContain("abc123token");
  });

  it("statuses are identical to the planner's own dry-run output for the same state", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    // A curated identity, pinned by the user, so the compared status set is mixed
    // (`user_modified` + `pending`) rather than uniformly pending.
    await seedSettings(piHomeKey, ["npm:pi-web-access@1.2.3"]);
    const { registry } = boot(home, config);

    const res = await rpcList(registry);
    const wireStatuses = (res.packs[0]?.packages ?? [])
      .map((p) => [p.identity, p.status] as const)
      .toSorted();

    const direct = planSync({
      catalog: CURATED_PACKS,
      packs: [],
      state: { offered: {}, failures: {} },
      settingsPackages: ["npm:pi-web-access@1.2.3"],
    });
    const plannerStatuses = direct.entries.map((e) => [e.identity, e.status] as const).toSorted();

    expect(wireStatuses).toEqual(plannerStatuses);
  });
});

describe("extension_packs_set_request", () => {
  it("with an empty (valid) selection: persists to config.json, runs a sync, returns a report; a subsequent list shows it", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry, configPath } = boot(home, config, succeedAlways);

    const res = await rpcSet(registry, { packs: [] });
    expect(res.ok).toBe(true);
    expect(res.report?.outcome).toBe("ok");
    expect(res.report?.installed).toHaveLength(3);

    const rawConfig = persistedConfigSchema.parse(JSON.parse(readFileSync(configPath, "utf8")));
    expect(rawConfig.daemon.extensions.packs).toEqual([]);

    const list = await rpcList(registry);
    expect(list.selected).toEqual([]);
  });

  it("a damaged config.json ⇒ { ok: false, error } naming the file, bytes untouched, selection kept, no sync", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { packs: ["kept"] } },
    });
    await seedSettings(effectivePiHomeKey(config), []);
    const spawn = vi.fn(succeedAlways);
    const { registry, configPath } = boot(home, config, spawn);
    const damaged = '{ "daemon": { "auth": { "password": "$2a$10$hash"';
    await writeFile(configPath, damaged, "utf8");

    const res = await rpcSet(registry, { packs: [] });

    expect(res.ok).toBe(false);
    expect(res.error).toContain(configPath);
    expect(res.report).toBeUndefined();
    expect(res.selected).toEqual(["kept"]);
    expect(spawn).not.toHaveBeenCalled();
    expect(readFileSync(configPath, "utf8")).toBe(damaged);
  });

  it("in-memory effect: after set, a later sync('manual') on the same running daemon plans against the new selection (no restart)", async () => {
    const home = await tempHome();
    // Only `core` exists in the manifest today, so a non-empty selection round-trip isn't
    // reachable; this instead proves the in-memory-update path itself: `setSelectedPacks` must
    // mutate the SAME config object `runSync` reads on every call, not a copy — the regression
    // this task's spec calls out for the stale-selection bug.
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry, service } = boot(home, config, succeedAlways);

    await rpcSet(registry, { packs: [] });
    // A later manual sync on the SAME service instance (no new ExtensionsService constructed).
    const report = await service.sync("manual");
    expect(report.outcome).toBe("noop"); // already installed by the set's own triggered sync
  });

  it("unknown slug ⇒ { ok: false, error }, config.json unchanged, no sync spawned, no report, never rpc_error", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const spawn = vi.fn(succeedAlways);
    const { registry, configPath } = boot(home, config, spawn);

    const res = await rpcSet(registry, { packs: ["does-not-exist"] });

    expect(res.ok).toBe(false);
    expect(res.error).toContain("does-not-exist");
    expect(res.report).toBeUndefined();
    expect(spawn).not.toHaveBeenCalled();
    expect(() => statSync(configPath)).toThrow(); // never even created
  });

  // A non-conforming client can put anything in `packs`: `ctx.message` reaches the handler as an
  // unvalidated `Record<string, unknown>`. Coercing a malformed value would read as "deselect
  // everything" and persist an empty selection — silent data loss, so it must be rejected.
  it.each([
    ["a bare string", "core"],
    ["an array with a non-string element", ["core", 42]],
    ["an object", { core: true }],
    ["null", null],
  ])(
    "malformed packs (%s) ⇒ { ok: false }, nothing persisted, no sync spawned",
    async (_label, packs) => {
      const home = await tempHome();
      const config = configWithPiHome(home);
      await seedSettings(effectivePiHomeKey(config), []);
      const spawn = vi.fn(succeedAlways);
      const { registry, configPath } = boot(home, config, spawn);

      const res = await rpcSet(registry, { packs });

      expect(res.ok).toBe(false);
      expect(res.error).toContain("invalid packs");
      expect(res.report).toBeUndefined();
      expect(res.selected).toEqual([]); // selection untouched
      expect(spawn).not.toHaveBeenCalled();
      expect(() => statSync(configPath)).toThrow(); // never even created
    },
  );

  it("without packs: runs sync('manual'), leaves config.json byte-identical, leaves selected unchanged", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry, configPath } = boot(home, config, succeedAlways);

    // Seed a config.json the handler must never touch (no `packs` in the request).
    await mkdir(home, { recursive: true });
    const before = JSON.stringify({ version: 1, daemon: { piHome: config.daemon.piHome } });
    await writeFile(configPath, before, "utf8");

    const res = await rpcSet(registry);
    expect(res.ok).toBe(true);
    expect(res.selected).toEqual([]);
    expect(res.report?.outcome).toBe("ok");

    expect(readFileSync(configPath, "utf8")).toBe(before);
  });

  it("manual sync is ungated: autoSync:false + no packs still installs; autoSync:false + packs installs nothing", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: false } },
    });
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry } = boot(home, config, succeedAlways);

    const manual = await rpcSet(registry);
    expect(manual.report?.installed).toHaveLength(3);

    // Fresh state for the second half: a new home so the `packs`-selection branch starts from
    // zero installs (this is the branch that must NOT install under autoSync:false).
    const home2 = await tempHome();
    const config2 = persistedConfigSchema.parse({
      daemon: { piHome: join(home2, "pihome"), extensions: { autoSync: false } },
    });
    const piHomeKey2 = effectivePiHomeKey(config2);
    await seedSettings(piHomeKey2, []);
    const { registry: registry2 } = boot(home2, config2, succeedAlways);

    const selection = await rpcSet(registry2, { packs: [] });
    expect(selection.ok).toBe(true);
    expect(selection.report?.installed).toEqual([]);
    expect(selection.report?.outcome).toBe("noop");
  });

  it("with autoSync:false, set WITH packs persists the selection and returns a report with no installs; list still reports full statuses", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: false } },
    });
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const { registry, configPath } = boot(home, config, succeedAlways);

    const res = await rpcSet(registry, { packs: [] });
    expect(res.ok).toBe(true);
    expect(res.report?.installed).toEqual([]);
    const rawConfig = persistedConfigSchema.parse(JSON.parse(readFileSync(configPath, "utf8")));
    expect(rawConfig.daemon.extensions.packs).toEqual([]);

    const list = await rpcList(registry);
    expect(list.packs[0]?.packages).toHaveLength(3);
  });

  it("concurrent set + a directly-triggered sync serialize through the single service mutex", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);

    // Integration test deliberately exercising real timer behavior: the call chain crosses real
    // fs I/O (readSettings/loadExtensionsState) before reaching the mutex-guarded install batch,
    // so a microtask-flush loop can't stand in for genuine event-loop interleaving here — a short
    // real delay on the FIRST spawned action is what gives a genuinely concurrent second `sync()`
    // call a chance to start (and prove it doesn't). Mirrors the identical precedent in
    // extensions-service.test.ts's own concurrent-sync test.
    let inFlight = 0;
    let maxConcurrent = 0;
    const blockingSpawn: InstallSpawn = async () => {
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 5);
      await promise;
      inFlight--;
      return { exitCode: 0, stderr: "" };
    };
    const { registry, service } = boot(home, config, blockingSpawn);

    const [setResult, bootReport] = await Promise.all([
      rpcSet(registry, { packs: [] }),
      service.sync("bootstrap"),
    ]);

    expect(maxConcurrent).toBe(1); // never two install batches running at once
    // One of the two runs installs all 5; the other, running second against already-installed
    // state, is a noop re-plan — never the same report object.
    const outcomes = [setResult.report?.outcome, bootReport.outcome].toSorted();
    expect(outcomes).toEqual(["noop", "ok"]);
  });
});

describe("extension_packs_set_request — removal on deselect", () => {
  const MOLAGENT = "git:github.com/avatsaev/pi-molagent";

  async function bootWithScience(
    spawn: InstallSpawn,
  ): Promise<{ registry: HandlerRegistry; home: string }> {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { packs: ["science"] } },
    });
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, [MOLAGENT]);
    await saveExtensionsState(home, {
      version: 1,
      piHomes: {
        [piHomeKey]: {
          offered: {
            "github.com/avatsaev/pi-molagent": {
              installedSpec: MOLAGENT,
              atVersion: "0.0.1",
              at: "t",
            },
          },
          failures: {},
        },
      },
    });
    return { registry: boot(home, config, spawn).registry, home };
  }

  it("dropping science answers a schema-valid report naming what was removed; the list then shows science off", async () => {
    const commands: string[][] = [];
    const { registry } = await bootWithScience(async ({ command }) => {
      commands.push(command.slice(-2));
      return { exitCode: 0, stderr: "" };
    });

    const res = await rpcSet(registry, { packs: [] });

    expect(res.ok).toBe(true);
    expect(commands.filter(([verb]) => verb === "remove")).toEqual([["remove", MOLAGENT]]);
    expect(res.report?.removed).toEqual([MOLAGENT]);
    // Removals run first, then core's three installs.
    expect(commands.map(([verb]) => verb)).toEqual(["remove", "install", "install", "install"]);
    expect(res.selected).toEqual([]);
  });

  it("a failing remove answers ok:true with the failure carrying action remove", async () => {
    const { registry } = await bootWithScience(async ({ command }) =>
      command.includes("remove") ? { exitCode: 1, stderr: "boom" } : { exitCode: 0, stderr: "" },
    );

    const res = await rpcSet(registry, { packs: [] });

    expect(res.ok).toBe(true);
    expect(res.report?.failures).toMatchObject([
      { pack: "science", action: "remove", reason: "remove_failed", message: "boom" },
    ]);
    const science = res.packs.find((p) => p.id === "science");
    expect(science?.packages[0]?.status).toBe("left_installed");
  });

  it("a manual sync (no packs) never removes", async () => {
    const commands: string[][] = [];
    const { registry } = await bootWithScience(async ({ command }) => {
      commands.push(command.slice(-2));
      return { exitCode: 0, stderr: "" };
    });
    await rpcSet(registry, { packs: [] }); // the drop itself removes
    commands.length = 0;

    await rpcSet(registry, {});
    expect(commands.filter(([verb]) => verb === "remove")).toEqual([]);
  });
});

describe("extensions_update_request", () => {
  it("runs `pi update --extensions` once, bounded at 600 s, and answers ok with the list fields", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    await seedSettings(effectivePiHomeKey(config), []);
    const calls: { command: string[]; timeoutMs: number }[] = [];
    const { registry } = boot(home, config, async ({ command, timeoutMs }) => {
      calls.push({ command, timeoutMs });
      return { exitCode: 0, stderr: "" };
    });

    const res = await rpcUpdate(registry);
    expect(res.ok).toBe(true);
    expect(res.error).toBeUndefined();
    expect(res.syncInProgress).toBe(false);
    expect(res.packs.map((p) => p.id)).toEqual(Object.keys(CURATED_PACKS));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command.slice(-2)).toEqual(["update", "--extensions"]);
    expect(calls[0]?.timeoutMs).toBe(600_000);
  });

  it("a failing pi answers ok:false with the reason, credentials redacted, never rpc_error", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const { registry } = boot(home, config, async () => ({
      exitCode: 1,
      stderr: "fatal: could not read https://user:sekret@github.com/o/r.git",
    }));

    const res = await rpcUpdate(registry);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/pi update --extensions exited 1/);
    expect(res.error).not.toMatch(/sekret/);
  });
});

/** A managed Python that answers `status` and starts nothing; `touched` counts every other call. */
function pythonAt(status: PythonStatus | null): {
  python: PythonPrerequisite;
  touched: string[];
} {
  const touched: string[] = [];
  const python: PythonPrerequisite = {
    status: () => status,
    onChange: () => () => undefined,
    ensure: async () => {
      touched.push("ensure");
      return status ?? { state: "off" };
    },
    remove: async () => {
      touched.push("remove");
    },
    stop: async () => {
      touched.push("stop");
    },
  };
  return { python, touched };
}

async function listWith(
  status: PythonStatus | null,
  packs: string[],
): Promise<{ list: ExtensionPacksListResponse; touched: string[] }> {
  const home = await tempHome();
  const config = persistedConfigSchema.parse({
    daemon: { piHome: join(home, "pihome"), extensions: { packs, autoSync: false } },
  });
  const { python, touched } = pythonAt(status);
  const service = new ExtensionsService({
    home,
    config,
    logger: silentLogger(),
    spawn: succeedAlways,
    python,
  });
  const registry = new HandlerRegistry();
  registerExtensionsHandlers(registry, { service, logger: silentLogger() });
  return { list: await rpcList(registry), touched };
}

describe("pack prerequisites on the wire (features/managed-python.md § Wire)", () => {
  it("a selected Science pack carries the state of its Python, and no other pack does", async () => {
    const { list } = await listWith({ state: "installing", step: "packages" }, ["science"]);
    expect(list.packs.find((p) => p.id === "science")?.prerequisites).toEqual([
      { id: "python", title: "Python", state: "installing", step: "packages" },
    ]);
    expect(list.packs.find((p) => p.id === "core")?.prerequisites).toBeUndefined();
  });

  it("carries every member of each of the five states", async () => {
    const states: PythonStatus[] = [
      { state: "host", path: "/usr/bin/python3" },
      { state: "installing", step: "tool" },
      {
        state: "ready",
        path: "/h/python/current/bin/python",
        pythonVersion: "3.13.18",
        setId: "ab",
      },
      {
        state: "failed",
        reason: "offline",
        message: "Could not download uv",
        command: "uv venv x",
        retryAt: "2026-12-10T09:00:00.000Z",
      },
      { state: "off" },
    ];
    for (const status of states) {
      const { list } = await listWith(status, ["science"]);
      expect(list.packs.find((p) => p.id === "science")?.prerequisites).toEqual([
        { id: "python", title: "Python", ...status },
      ]);
    }
  });

  it("a pack that is not selected, a daemon with no state yet and one without Python carry none", async () => {
    const unselected = await listWith({ state: "off" }, []);
    expect(unselected.list.packs.every((p) => p.prerequisites === undefined)).toBe(true);

    const noState = await listWith(null, ["science"]);
    expect(noState.list.packs.every((p) => p.prerequisites === undefined)).toBe(true);

    const home = await tempHome();
    const { registry } = boot(
      home,
      persistedConfigSchema.parse({
        daemon: { piHome: join(home, "pihome"), extensions: { packs: ["science"] } },
      }),
    );
    const bare = await rpcList(registry);
    expect(bare.packs.every((p) => p.prerequisites === undefined)).toBe(true);
  });

  it("a list request starts nothing, however often it comes", async () => {
    const { touched } = await listWith({ state: "installing", step: "python" }, ["science"]);
    expect(touched).toEqual([]);
  });

  it("a set request's response and sync report carry the prerequisites", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: true } },
    });
    const state: PythonStatus = {
      state: "failed",
      reason: "offline",
      message: "Could not download uv",
    };
    const { python } = pythonAt(state);
    const service = new ExtensionsService({
      home,
      config,
      logger: silentLogger(),
      spawn: succeedAlways,
      python,
    });
    const registry = new HandlerRegistry();
    registerExtensionsHandlers(registry, { service, logger: silentLogger() });

    const set = await rpcSet(registry, { packs: ["science"] });
    expect(set.ok).toBe(true);
    expect(set.report?.outcome).toBe("ok");
    expect(set.report?.prerequisites).toEqual([
      { id: "python", state: "failed", reason: "offline" },
    ]);
    expect(set.packs.find((p) => p.id === "science")?.prerequisites?.[0]).toMatchObject({
      state: "failed",
      reason: "offline",
    });
  });
});
