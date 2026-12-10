import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { silentLogger } from "../logging/logger.js";
import type { PassReason } from "../python/install-state.js";
import type { PythonStatus } from "../python/managed-python.js";
import { isAlive, killQuietly, readPid } from "../test-support/process-probe.js";
import { createLimiter, type LimitFunction } from "../util/concurrency.js";
import { effectivePiHomeKey, loadExtensionsState } from "./extensions-state.js";
import {
  ExtensionsService,
  HOST_BUSY_LOOK_MS,
  HOST_BUSY_LOOKS,
  type PythonPrerequisite,
} from "./extensions-service.js";
import { identityOf } from "./pi-source.js";
import type { InstallSpawn, SyncReport } from "./sync-executor.js";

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
  return mkdtemp(join(tmpdir(), "pi-studio-extensions-service-"));
}

async function seedSettings(piHomeKey: string, packages: unknown[]): Promise<void> {
  await mkdir(piHomeKey, { recursive: true });
  await writeFile(join(piHomeKey, "settings.json"), JSON.stringify({ packages }), "utf8");
}

function configWithPiHome(home: string): PersistedConfig {
  return persistedConfigSchema.parse({ daemon: { piHome: join(home, "pihome") } });
}

describe("ExtensionsService.sync", () => {
  it("a fresh pi-home installs every offerable core entry (offline, injected seam)", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const service = new ExtensionsService({
      home,
      config,
      logger: silentLogger(),
      spawn: succeedAlways,
    });

    const report = await service.sync("bootstrap");
    expect(report.outcome).toBe("ok");
    expect(report.installed).toHaveLength(3);
    expect(report.failures).toEqual([]);
  });

  it("a pre-existing user-pinned entry is never installed over on first sync", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    // The user installed two of the curated packages themselves, before Pi-Studio ever ran here —
    // one pinned to an exact version, one filtered via the object form.
    await seedSettings(piHomeKey, [
      "npm:@juicesharp/rpiv-todo@0.4.1",
      { source: "npm:pi-web-access", tools: ["fetch"] },
    ]);
    const spawned: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      spawned.push(command.at(-1) as string);
      return { exitCode: 0, stderr: "" };
    };
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const report = await service.sync("bootstrap");

    // `pi install` is never spawned for either of the user's own entries — spawning it would let
    // pi's own settings-merge rewrite their pin/filter in place.
    expect(spawned).not.toContain("npm:@juicesharp/rpiv-todo");
    expect(spawned).not.toContain("npm:pi-web-access");
    expect(spawned).toHaveLength(1);
    expect(report.installed).toHaveLength(1);

    const described = await service.describe();
    expect(described.entries.find((e) => e.identity === "@juicesharp/rpiv-todo")?.status).toBe(
      "user_modified",
    );
    expect(described.entries.find((e) => e.identity === "pi-web-access")?.status).toBe(
      "user_modified",
    );
  });

  it("second sync with an unchanged manifest performs zero installs (outcome noop)", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    await service.sync("bootstrap");
    spawn.mockClear();
    const second = await service.sync("bootstrap");

    expect(second.outcome).toBe("noop");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("persists a { at, outcome } lastSync summary readable via describe()", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const service = new ExtensionsService({
      home,
      config,
      logger: silentLogger(),
      spawn: succeedAlways,
    });

    await service.sync("bootstrap");
    const described = await service.describe();
    expect(described.lastSync?.outcome).toBe("ok");
    expect(described.lastSync?.at).toBeTruthy();
  });

  it("autoSync: false ⇒ bootstrap/selection perform no installs and never spawn pi", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: false } },
    });
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const bootstrapReport = await service.sync("bootstrap");
    const selectionReport = await service.sync("selection");
    expect(spawn).not.toHaveBeenCalled();
    expect(bootstrapReport.installed).toEqual([]);
    expect(selectionReport.installed).toEqual([]);
  });

  it("autoSync: false ⇒ manual still runs (the explicit escape hatch)", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: false } },
    });
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const report = await service.sync("manual");
    expect(spawn).toHaveBeenCalled();
    expect(report.installed).toHaveLength(3);
  });

  it("malformed settings.json ⇒ outcome skipped, no spawn, file left untouched", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await mkdir(piHomeKey, { recursive: true });
    await writeFile(join(piHomeKey, "settings.json"), "{not valid json", "utf8");
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const report = await service.sync("bootstrap");
    expect(report.outcome).toBe("skipped");
    expect(spawn).not.toHaveBeenCalled();
    expect(await readFile(join(piHomeKey, "settings.json"), "utf8")).toBe("{not valid json");
  });

  it("corrupt extensions-state.json ⇒ outcome skipped, zero actions, file left byte-identical", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    await mkdir(home, { recursive: true });
    await writeFile(join(home, "extensions-state.json"), "{also not valid", "utf8");
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const report = await service.sync("bootstrap");
    expect(report.outcome).toBe("skipped");
    expect(spawn).not.toHaveBeenCalled();
    expect(await readFile(join(home, "extensions-state.json"), "utf8")).toBe("{also not valid");
  });

  it("concurrent sync() calls serialize: two overlapping calls produce one run then a re-plan", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    let inFlight = 0;
    let maxConcurrent = 0;
    const spawn: InstallSpawn = async () => {
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return { exitCode: 0, stderr: "" };
    };
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const [first, second] = await Promise.all([
      service.sync("bootstrap"),
      service.sync("bootstrap"),
    ]);
    // Never overlapping: the second run only starts once the first's actions are all done.
    expect(maxConcurrent).toBe(1);
    // First run installs everything; the second sees it all already offered ⇒ noop.
    expect(first.installed).toHaveLength(3);
    expect(second.outcome).toBe("noop");
  });

  it("a partial sync logs at warn, never error", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const warnCalls: unknown[] = [];
    const errorCalls: unknown[] = [];
    const logger = {
      ...silentLogger(),
      warn: (...args: unknown[]) => warnCalls.push(args),
      error: (...args: unknown[]) => errorCalls.push(args),
    };
    const spawn = failWebAccess;
    const service = new ExtensionsService({ home, config, logger, spawn });

    const report = await service.sync("bootstrap");
    expect(report.outcome).toBe("partial");
    expect(errorCalls).toEqual([]);
    expect(warnCalls.length).toBeGreaterThan(0);
  });
});

describe("ExtensionsService.describe", () => {
  it("reports statuses without writing anything (dry-run)", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    const piHomeKey = effectivePiHomeKey(config);
    await seedSettings(piHomeKey, []);
    const service = new ExtensionsService({ home, config, logger: silentLogger() });

    const described = await service.describe();
    expect(described.autoSync).toBe(true);
    expect(described.selected).toEqual([]);
    expect(described.entries).toHaveLength(4);
    expect(
      described.entries.filter((e) => e.pack === "core").every((e) => e.status === "pending"),
    ).toBe(true);
    expect(described.entries.filter((e) => e.pack === "science").map((e) => e.status)).toEqual([
      "not_selected",
    ]);
    expect(described.syncInProgress).toBe(false);
    expect(await loadExtensionsState(home)).toEqual({ version: 1, piHomes: {} });
  });

  it("always works even when autoSync is false", async () => {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: false } },
    });
    const service = new ExtensionsService({ home, config, logger: silentLogger() });
    const described = await service.describe();
    expect(described.autoSync).toBe(false);
    expect(described.entries).toHaveLength(4);
  });
});

describe("ExtensionsService.close", () => {
  const SHUTTING_DOWN = "the daemon is shutting down";
  const homes: string[] = [];
  const leftovers: number[] = [];

  afterEach(async () => {
    for (const pid of leftovers.splice(0)) killQuietly(pid);
    await Promise.all(homes.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function trackedHome(): Promise<string> {
    const home = await tempHome();
    homes.push(home);
    return home;
  }

  it("rejects a queued sync, ends the running one after its install and records no failure", async () => {
    const home = await trackedHome();
    const config = configWithPiHome(home);
    const started = Promise.withResolvers<void>();
    const childDies = Promise.withResolvers<void>();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      calls.push(command.at(-1) as string);
      started.resolve();
      await childDies.promise;
      return { exitCode: null, stderr: "" }; // killed by the stop
    };
    const service = new ExtensionsService({ home, config, logger: silentLogger(), spawn });

    const running = service.sync("bootstrap");
    await started.promise;
    const queued = service.sync("manual");
    const closing = service.close();
    childDies.resolve();

    await Promise.all([
      expect(running).rejects.toThrow(SHUTTING_DOWN),
      expect(queued).rejects.toThrow(SHUTTING_DOWN),
      closing,
    ]);
    expect(calls).toHaveLength(1); // the rest of the plan and the queued sync never started
    const state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    expect(state.piHomes[effectivePiHomeKey(config)]?.failures).toEqual({});
  });

  it("rejects a sync requested after close and spawns nothing", async () => {
    const home = await trackedHome();
    const spawn = vi.fn(succeedAlways);
    const service = new ExtensionsService({
      home,
      config: configWithPiHome(home),
      logger: silentLogger(),
      spawn,
    });

    await service.close();

    await expect(service.sync("manual")).rejects.toThrow(SHUTTING_DOWN);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("kills a child started through its own seam (a real sleep 60)", async () => {
    const home = await trackedHome();
    const service = new ExtensionsService({
      home,
      config: configWithPiHome(home),
      logger: silentLogger(),
    });
    const running = service.installSpawn({
      command: ["sh", "-c", 'echo $$ > "$1"; exec sleep 60', "sh", join(home, "pid")],
      env: { PATH: process.env.PATH ?? "" },
      timeoutMs: 60_000,
    });
    const pid = await readPid(join(home, "pid"));
    leftovers.push(pid);

    await service.close();

    expect(isAlive(pid)).toBe(false);
    await expect(running).resolves.toMatchObject({ exitCode: null });
  });
});

const MOLAGENT = "git:github.com/avatsaev/pi-molagent";

/** Pi's own rule for a `settings.json` package entry: the string itself or its `.source`. */
function sourceOf(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (entry && typeof entry === "object" && "source" in entry && typeof entry.source === "string") {
    return entry.source;
  }
  return "";
}

/** A `pi` over a real `settings.json`: `install` adds the spec (rewriting an entry of the same
 *  identity), `remove` drops every entry of the spec's identity and exits 1 when none matched —
 *  what the bundled pi does (probed: `pi remove` of an absent package prints "No matching package
 *  found" and exits 1). Every call is recorded as its `[verb, spec]`. */
function fakePi(
  piHomeKey: string,
  calls: string[][],
  options: { failRemove?: boolean } = {},
): InstallSpawn {
  return async ({ command }) => {
    const [verb, spec] = command.slice(-2) as [string, string];
    calls.push([verb, spec]);
    const path = join(piHomeKey, "settings.json");
    let packages: unknown[] = [];
    try {
      packages =
        (JSON.parse(await readFile(path, "utf8")) as { packages?: unknown[] }).packages ?? [];
    } catch {
      // no settings.json yet
    }
    const same = (entry: unknown): boolean => identityOf(sourceOf(entry)) === identityOf(spec);
    let next = packages;
    if (verb === "install") {
      next = packages.some(same) ? packages.map((p) => (same(p) ? spec : p)) : [...packages, spec];
    } else if (verb === "remove") {
      if (options.failRemove) return { exitCode: 1, stderr: "EACCES: permission denied" };
      next = packages.filter((p) => !same(p));
      if (next.length === packages.length) {
        return { exitCode: 1, stderr: `No matching package found for ${spec}` };
      }
    }
    await mkdir(piHomeKey, { recursive: true });
    await writeFile(path, JSON.stringify({ packages: next }), "utf8");
    return { exitCode: 0, stderr: "" };
  };
}

async function settingsOf(piHomeKey: string): Promise<unknown[]> {
  const raw = await readFile(join(piHomeKey, "settings.json"), "utf8");
  return (JSON.parse(raw) as { packages: unknown[] }).packages;
}

/** What `extension_packs_set_request` does: persist the selection, then sync with what it dropped. */
async function select(service: ExtensionsService, packs: string[]): Promise<SyncReport> {
  const dropped = await service.setSelectedPacks(packs);
  return service.sync("selection", dropped);
}

async function offeredIdentities(home: string, piHomeKey: string): Promise<string[]> {
  const state = await loadExtensionsState(home);
  if (state === "unreadable") throw new Error("state unreadable");
  return Object.keys(state.piHomes[piHomeKey]?.offered ?? {});
}

describe("ExtensionsService — removal on deselect", () => {
  /** A daemon with core and science installed by the fake pi. */
  async function installedScience(
    options: { autoSync?: boolean; failRemove?: boolean } = {},
  ): Promise<{
    service: ExtensionsService;
    config: PersistedConfig;
    home: string;
    piHomeKey: string;
    calls: string[][];
  }> {
    const home = await tempHome();
    const config = persistedConfigSchema.parse({
      daemon: { piHome: join(home, "pihome"), extensions: { autoSync: true } },
    });
    const piHomeKey = effectivePiHomeKey(config);
    const calls: string[][] = [];
    const service = new ExtensionsService({
      home,
      config,
      logger: silentLogger(),
      spawn: fakePi(piHomeKey, calls, options),
    });
    await service.sync("bootstrap");
    const report = await select(service, ["science"]);
    expect(report.installed).toEqual(["github.com/avatsaev/pi-molagent"]);
    config.daemon.extensions.autoSync = options.autoSync ?? true;
    calls.length = 0;
    return { service, config, home, piHomeKey, calls };
  }

  it("dropping science removes pi-molagent with its installed spec, forgets the record, reports it and lists not_selected", async () => {
    const { service, home, piHomeKey, calls } = await installedScience();

    const report = await select(service, []);

    expect(calls).toEqual([["remove", MOLAGENT]]);
    expect(report).toMatchObject({
      outcome: "ok",
      installed: [],
      removed: [MOLAGENT],
      failures: [],
    });
    expect(report.kept).toBeUndefined();
    expect(await settingsOf(piHomeKey)).not.toContain(MOLAGENT);
    expect(await offeredIdentities(home, piHomeKey)).not.toContain(
      "github.com/avatsaev/pi-molagent",
    );
    const described = await service.describe();
    const entry = described.entries.find((e) => e.pack === "science");
    expect(entry?.status).toBe("not_selected");
    // `core` is never touched: its three entries stay offered and installed.
    expect(described.entries.filter((e) => e.pack === "core").map((e) => e.status)).toEqual([
      "installed",
      "installed",
      "installed",
    ]);
  });

  it("an entry the person changed by hand is not removed and is named under kept; its record is forgotten", async () => {
    const { service, home, piHomeKey, calls } = await installedScience();
    const settings = await settingsOf(piHomeKey);
    await seedSettings(
      piHomeKey,
      settings.map((p) => (p === MOLAGENT ? `${MOLAGENT}@v1` : p)),
    );

    const report = await select(service, []);

    expect(calls).toEqual([]);
    expect(report.removed).toBeUndefined();
    expect(report.kept).toEqual([
      { identity: "github.com/avatsaev/pi-molagent", source: MOLAGENT, pack: "science" },
    ]);
    expect(await settingsOf(piHomeKey)).toContain(`${MOLAGENT}@v1`);
    expect(await offeredIdentities(home, piHomeKey)).not.toContain(
      "github.com/avatsaev/pi-molagent",
    );
    const entry = (await service.describe()).entries.find((e) => e.pack === "science");
    expect(entry?.status).toBe("left_installed");
  });

  it("a failing remove is reported with action remove, keeps the record and the entry reads left_installed", async () => {
    const { service, home, piHomeKey, calls } = await installedScience({ failRemove: true });

    const report = await select(service, []);

    expect(calls).toEqual([["remove", MOLAGENT]]);
    expect(report.outcome).toBe("failed");
    expect(report.removed).toBeUndefined();
    expect(report.failures).toEqual([
      {
        identity: "github.com/avatsaev/pi-molagent",
        source: MOLAGENT,
        pack: "science",
        reason: "remove_failed",
        action: "remove",
        message: "EACCES: permission denied",
      },
    ]);
    expect(await offeredIdentities(home, piHomeKey)).toContain("github.com/avatsaev/pi-molagent");
    const entry = (await service.describe()).entries.find((e) => e.pack === "science");
    expect(entry?.status).toBe("left_installed");
    expect(entry?.lastError).toMatchObject({ reason: "remove_failed", attempts: 1 });
  });

  it("selecting the pack again after a removal installs it (not user_removed)", async () => {
    const { service, calls, piHomeKey } = await installedScience();
    await select(service, []);
    calls.length = 0;

    const report = await select(service, ["science"]);

    expect(calls).toEqual([["install", MOLAGENT]]);
    expect(report.installed).toEqual(["github.com/avatsaev/pi-molagent"]);
    expect(await settingsOf(piHomeKey)).toContain(MOLAGENT);
    const entry = (await service.describe()).entries.find((e) => e.pack === "science");
    expect(entry?.status).toBe("installed");
  });

  it("a pack the person removed by hand is simply forgotten on deselect: nothing spawned, re-selecting installs it", async () => {
    const { service, calls, piHomeKey } = await installedScience();
    await seedSettings(
      piHomeKey,
      (await settingsOf(piHomeKey)).filter((p) => p !== MOLAGENT),
    );

    const dropReport = await select(service, []);
    expect(calls).toEqual([]);
    expect(dropReport).toMatchObject({ outcome: "noop", failures: [] });

    const again = await select(service, ["science"]);
    expect(calls).toEqual([["install", MOLAGENT]]);
    expect(again.installed).toEqual(["github.com/avatsaev/pi-molagent"]);
  });

  it("with autoSync off the drop persists, nothing is spawned and the record stays", async () => {
    const { service, config, home, piHomeKey, calls } = await installedScience({ autoSync: false });

    const report = await select(service, []);

    expect(calls).toEqual([]);
    expect(report).toMatchObject({ outcome: "noop", installed: [], failures: [] });
    expect(report.removed).toBeUndefined();
    expect(config.daemon.extensions.packs).toEqual([]);
    expect(await settingsOf(piHomeKey)).toContain(MOLAGENT);
    expect(await offeredIdentities(home, piHomeKey)).toContain("github.com/avatsaev/pi-molagent");
    const entry = (await service.describe()).entries.find((e) => e.pack === "science");
    expect(entry?.status).toBe("left_installed");
  });

  it("bootstrap and manual syncs never remove, even for a pack dropped earlier without a removal", async () => {
    const { service, config, calls, piHomeKey } = await installedScience();
    config.daemon.extensions.packs = []; // dropped by some other route (a config edit)

    await service.sync("bootstrap");
    await service.sync("manual");
    await service.sync("bootstrap", ["science"]); // `dropped` is read for `selection` only
    await service.sync("manual", ["science"]);

    expect(calls.filter(([verb]) => verb === "remove")).toEqual([]);
    expect(await settingsOf(piHomeKey)).toContain(MOLAGENT);
  });

  it("a pack selected again by a request queued behind the drop is not removed", async () => {
    const { service, calls, piHomeKey } = await installedScience();

    const dropped = await service.setSelectedPacks([]);
    await service.setSelectedPacks(["science"]);
    const report = await service.sync("selection", dropped);

    expect(dropped).toEqual(["science"]);
    expect(calls).toEqual([]);
    expect(report.removed).toBeUndefined();
    expect(await settingsOf(piHomeKey)).toContain(MOLAGENT);
  });

  it("setSelectedPacks resolves to previous minus the new selection minus core, deduped", async () => {
    const { service } = await installedScience();
    expect(await service.setSelectedPacks(["core", "science"])).toEqual([]);
    expect(await service.setSelectedPacks(["core"])).toEqual(["science"]);
    expect(await service.setSelectedPacks([])).toEqual([]);
  });
});

function withHook(
  config: PersistedConfig,
  home: string,
  spawn: InstallSpawn = succeedAlways,
): { service: ExtensionsService; reasons: string[] } {
  const reasons: string[] = [];
  const service = new ExtensionsService({
    home,
    config,
    logger: silentLogger(),
    spawn,
    onChanged: (reason) => reasons.push(reason),
  });
  return { service, reasons };
}

describe("ExtensionsService — onChanged broadcast hook", () => {
  it("every sync trigger ends with one sync notification, noop included", async () => {
    const home = await tempHome();
    const { service, reasons } = withHook(configWithPiHome(home), home);

    await service.sync("bootstrap");
    expect(reasons).toEqual(["sync"]);
    const second = await service.sync("manual");
    expect(second.outcome).toBe("noop");
    await service.sync("selection");
    expect(reasons).toEqual(["sync", "sync", "sync"]);
  });

  it("a gated-off sync (autoSync false) and a skipped sync (malformed settings.json) still notify", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    config.daemon.extensions.autoSync = false;
    const gated = withHook(config, home);
    expect((await gated.service.sync("bootstrap")).outcome).toBe("noop");
    expect(gated.reasons).toEqual(["sync"]);

    const home2 = await tempHome();
    const config2 = configWithPiHome(home2);
    await mkdir(effectivePiHomeKey(config2), { recursive: true });
    await writeFile(join(effectivePiHomeKey(config2), "settings.json"), "{nope", "utf8");
    const skipped = withHook(config2, home2);
    expect((await skipped.service.sync("manual")).outcome).toBe("skipped");
    expect(skipped.reasons).toEqual(["sync"]);
  });

  it("a persisted selection notifies selection, then its sync notifies sync", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    config.daemon.extensions.autoSync = false;
    const { service, reasons } = withHook(config, home);

    const dropped = await service.setSelectedPacks(["science"]);
    expect(reasons).toEqual(["selection"]);
    await service.sync("selection", dropped);
    expect(reasons).toEqual(["selection", "sync"]);
  });

  it("notifies after the mutex is released: a re-list from the hook sees syncInProgress false", async () => {
    const home = await tempHome();
    const config = configWithPiHome(home);
    let seen: boolean | undefined;
    const service: ExtensionsService = new ExtensionsService({
      home,
      config,
      logger: silentLogger(),
      spawn: succeedAlways,
      onChanged: () => {
        void service.describe().then((d) => (seen = d.syncInProgress));
      },
    });

    await service.sync("bootstrap");
    await vi.waitFor(() => expect(seen).toBe(false));
  });

  it("a throwing hook never fails the sync or the selection", async () => {
    const home = await tempHome();
    const service = new ExtensionsService({
      home,
      config: configWithPiHome(home),
      logger: silentLogger(),
      spawn: succeedAlways,
      onChanged: () => {
        throw new Error("boom");
      },
    });

    await expect(service.setSelectedPacks([])).resolves.toEqual([]);
    expect((await service.sync("bootstrap")).outcome).toBe("ok");
  });

  it("a sync refused because the daemon is stopping does not notify", async () => {
    const home = await tempHome();
    const { service, reasons } = withHook(configWithPiHome(home), home);

    await service.close();
    await expect(service.sync("bootstrap")).rejects.toThrow();
    expect(reasons).toEqual([]);
  });
});

describe("ExtensionsService.update", () => {
  it("notifies update once it has ended, success or failure", async () => {
    const home = await tempHome();
    const ok = withHook(configWithPiHome(home), home, succeedAlways);
    expect(await ok.service.update()).toEqual({ ok: true });
    expect(ok.reasons).toEqual(["update"]);

    const failing = withHook(configWithPiHome(home), home, async () => ({
      exitCode: 1,
      stderr: "boom",
    }));
    const result = await failing.service.update();
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/exited 1: boom/);
    expect(failing.reasons).toEqual(["update"]);
  });

  it("waits for the shared Pi packages lock and reports syncInProgress meanwhile", async () => {
    const home = await tempHome();
    const piPackagesLock = createLimiter(1);
    const spawned: string[][] = [];
    const service = new ExtensionsService({
      home,
      config: configWithPiHome(home),
      logger: silentLogger(),
      piPackagesLock,
      spawn: async ({ command }) => {
        spawned.push(command);
        return { exitCode: 0, stderr: "" };
      },
    });

    const gate = Promise.withResolvers<void>();
    const held = piPackagesLock(() => gate.promise);
    const pending = service.update();
    await vi.waitFor(() => expect(piPackagesLock.pendingCount).toBe(1));
    expect(spawned).toEqual([]);
    expect((await service.describe()).syncInProgress).toBe(true);

    gate.resolve();
    await held;
    expect(await pending).toEqual({ ok: true });
    expect(spawned).toHaveLength(1);
  });
});

/** A `ManagedPython` stand-in: it records what the service asks of it and answers what the test says. */
class FakePython implements PythonPrerequisite {
  readonly calls: string[] = [];
  current: PythonStatus | null = null;
  /** What `ensure` answers. */
  result: PythonStatus = {
    state: "ready",
    path: "/home/.pi-studio/python/current/bin/python",
    pythonVersion: "3.13.18",
    setId: "0123456789abcdef",
  };
  /** Runs inside `ensure`, before it answers. */
  duringEnsure: (() => Promise<void>) | undefined;
  private gate: PromiseWithResolvers<void> | undefined;
  private readonly listeners = new Set<(status: PythonStatus) => void>();

  /** The next `ensure` waits until `release()` (or a `remove()`, which stops an install). */
  hold(): void {
    this.gate = Promise.withResolvers<void>();
  }

  release(): void {
    this.gate?.resolve();
  }

  get ensures(): string[] {
    return this.calls.filter((call) => call.startsWith("ensure:"));
  }

  status(): PythonStatus | null {
    return this.current;
  }

  onChange(listener: (status: PythonStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(status: PythonStatus): void {
    this.current = status;
    for (const listener of this.listeners) listener(status);
  }

  async ensure(reason: PassReason): Promise<PythonStatus> {
    this.calls.push(`ensure:${reason}`);
    await this.duringEnsure?.();
    await this.gate?.promise;
    this.current = this.result;
    return this.result;
  }

  async remove(): Promise<void> {
    this.calls.push("remove");
    this.current = null;
    this.gate?.resolve();
  }

  async stop(): Promise<void> {
    this.calls.push("stop");
  }
}

/** The look timer, moved by hand. */
class FakeLookTimer {
  private timers: Array<{ ms: number; fn: () => void }> = [];

  after(ms: number, fn: () => void): () => void {
    const timer = { ms, fn };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((t) => t !== timer);
    };
  }

  get pending(): number {
    return this.timers.length;
  }

  get pendingMs(): number[] {
    return this.timers.map((t) => t.ms);
  }

  fire(): void {
    const timer = this.timers.shift();
    if (!timer) throw new Error("no look is armed");
    timer.fn();
  }
}

const HOST_BUSY: PythonStatus = {
  state: "failed",
  reason: "host_busy",
  message: "The machine is busy: the install waits.",
};

const READY: PythonStatus = {
  state: "ready",
  path: "/home/.pi-studio/python/current/bin/python",
  pythonVersion: "3.13.18",
  setId: "0123456789abcdef",
};

interface PythonRig {
  service: ExtensionsService;
  python: FakePython;
  timer: FakeLookTimer;
  /** Every `onChanged` reason, in order. */
  reasons: string[];
  /** The source of every package the packages step installed. */
  spawns: string[];
}

async function pythonRig(
  options: {
    packs?: string[];
    autoSync?: boolean;
    spawn?: InstallSpawn;
    piPackagesLock?: LimitFunction;
  } = {},
): Promise<PythonRig> {
  const home = await tempHome();
  const config = persistedConfigSchema.parse({
    daemon: {
      piHome: join(home, "pihome"),
      extensions: { packs: options.packs ?? ["science"], autoSync: options.autoSync ?? true },
    },
  });
  const python = new FakePython();
  const timer = new FakeLookTimer();
  const reasons: string[] = [];
  const spawns: string[] = [];
  const service = new ExtensionsService({
    home,
    config,
    logger: silentLogger(),
    spawn: async (args) => {
      spawns.push(args.command.at(-1) as string);
      return (options.spawn ?? succeedAlways)(args);
    },
    piPackagesLock: options.piPackagesLock,
    python,
    clock: timer,
    onChanged: (reason) => reasons.push(reason),
  });
  return { service, python, timer, reasons, spawns };
}

describe("ExtensionsService — the Python prerequisite", () => {
  it("a sync with Science selected calls ensure once, after the packages step and outside the Pi packages lock", async () => {
    const lock = createLimiter(1);
    const { service, python, spawns } = await pythonRig({ piPackagesLock: lock });
    let spawnsAtEnsure = -1;
    let lockBusyAtEnsure: number | undefined;
    const lockWasFree: string[] = [];
    python.duringEnsure = async () => {
      spawnsAtEnsure = spawns.length;
      lockBusyAtEnsure = lock.activeCount + lock.pendingCount;
      // The lock is free for Skills and package changes while the install runs.
      await lock(() => lockWasFree.push("free"));
    };

    const report = await service.sync("bootstrap");

    expect(python.calls).toEqual(["ensure:bootstrap"]);
    expect(spawns).toHaveLength(4); // core's three and pi-molagent: the packages step is over
    expect(spawnsAtEnsure).toBe(4);
    expect(lockBusyAtEnsure).toBe(0);
    expect(lockWasFree).toEqual(["free"]);
    expect(report.prerequisites).toEqual([{ id: "python", state: "ready" }]);
  });

  it("passes the reason of the pass: bootstrap, selection and manual", async () => {
    const { service, python } = await pythonRig();
    await service.sync("bootstrap");
    await service.sync("selection");
    await service.sync("manual");
    expect(python.calls).toEqual(["ensure:bootstrap", "ensure:selection", "ensure:manual"]);
  });

  it("deselecting Science removes the Python in the same pass, and nothing is ensured", async () => {
    const { service, python } = await pythonRig();
    await select(service, ["science"]);
    python.calls.length = 0;

    const report = await select(service, []);

    expect(python.ensures).toEqual([]);
    expect(python.calls).toContain("remove");
    expect(report.prerequisites).toBeUndefined();
  });

  it("a sync with no pack that lists python removes whatever is there, on every trigger", async () => {
    const { service, python } = await pythonRig({ packs: [] });
    await service.sync("bootstrap");
    await service.sync("manual");
    expect(python.calls).toEqual(["remove", "remove"]);
  });

  it("an existing Science user gets the install on the first start: a bootstrap pass, with no action by the user", async () => {
    // Selected before this daemon existed (config.json lists science), autoSync on by default.
    const { service, python } = await pythonRig({ packs: ["science"] });
    const report = await service.sync("bootstrap");
    expect(python.ensures).toEqual(["ensure:bootstrap"]);
    expect(report.prerequisites?.[0]?.id).toBe("python");
  });

  it("the answer of the sync waits for the install, and syncInProgress covers it", async () => {
    const { service, python } = await pythonRig();
    python.hold();
    let answered = false;
    const pending = service.sync("selection").then((report) => {
      answered = true;
      return report;
    });

    await vi.waitFor(() => expect(python.ensures).toHaveLength(1));
    expect(answered).toBe(false);
    expect((await service.describe()).syncInProgress).toBe(true);

    python.release();
    const report = await pending;
    expect(report.prerequisites).toEqual([{ id: "python", state: "ready" }]);
    expect((await service.describe()).syncInProgress).toBe(false);
  });

  it("autoSync off: nothing runs at start or on a selection change; a manual sync still does", async () => {
    const { service, python } = await pythonRig({ autoSync: false });
    expect((await service.sync("bootstrap")).prerequisites).toBeUndefined();
    await service.sync("selection");
    const dropped = await service.setSelectedPacks([]);
    await service.sync("selection", dropped);
    expect(python.calls).toEqual([]);

    await service.sync("manual");
    expect(python.calls).toEqual(["remove"]); // nothing selected now
    await service.setSelectedPacks(["science"]);
    await service.sync("manual");
    expect(python.ensures).toEqual(["ensure:manual"]);
  });

  it("the report names the prerequisite but its outcome is what it would be without Python", async () => {
    const offline: PythonStatus = {
      state: "failed",
      reason: "offline",
      message: "Could not download uv",
      command: "uv venv",
    };
    const failing = await pythonRig();
    failing.python.result = offline;
    const report = await failing.service.sync("bootstrap");
    expect(report.outcome).toBe("ok");
    expect(report.failures).toEqual([]);
    expect(report.prerequisites).toEqual([{ id: "python", state: "failed", reason: "offline" }]);

    // A package that fails is `partial` whatever the Python is in.
    const partial = await pythonRig({ spawn: failWebAccess });
    partial.python.result = READY;
    const partialReport = await partial.service.sync("bootstrap");
    expect(partialReport.outcome).toBe("partial");
    expect(partialReport.prerequisites).toEqual([{ id: "python", state: "ready" }]);
  });

  it("a daemon without a managed Python (the CLI, tests) reports no prerequisites and asks for none", async () => {
    const home = await tempHome();
    const service = new ExtensionsService({
      home,
      config: persistedConfigSchema.parse({
        daemon: { piHome: join(home, "pihome"), extensions: { packs: ["science"] } },
      }),
      logger: silentLogger(),
      spawn: succeedAlways,
    });
    expect((await service.sync("bootstrap")).prerequisites).toBeUndefined();
    expect((await service.describe()).prerequisites).toEqual({});
  });

  it("describe() reads the state from memory: no ensure, no remove, however often it is asked", async () => {
    const { service, python } = await pythonRig();
    expect((await service.describe()).prerequisites).toEqual({}); // no pass has run yet

    python.current = { state: "installing", step: "python" };
    for (let i = 0; i < 20; i += 1) await service.describe();

    expect(python.calls).toEqual([]);
    expect((await service.describe()).prerequisites).toEqual({
      science: [{ id: "python", status: { state: "installing", step: "python" } }],
    });
  });

  it("describe() lists a prerequisite only for a selected pack that has one", async () => {
    const { service, python } = await pythonRig({ packs: [] });
    python.current = { state: "off" };
    expect((await service.describe()).prerequisites).toEqual({});

    await service.setSelectedPacks(["science"]);
    expect((await service.describe()).prerequisites).toEqual({
      science: [{ id: "python", status: { state: "off" } }],
    });
  });

  it("each change of the state is one `prerequisite` notification, none once the daemon stops", async () => {
    const { service, python, reasons } = await pythonRig();
    python.emit({ state: "installing", step: "tool" });
    python.emit({ state: "installing", step: "python" });
    python.emit({ state: "installing", step: "packages" });
    expect(reasons).toEqual(["prerequisite", "prerequisite", "prerequisite"]);

    await service.close();
    python.emit({ state: "off" });
    expect(reasons).toHaveLength(3);
  });

  it("a deselection stops an install in flight at once, without waiting for the pass that runs it", async () => {
    const { service, python } = await pythonRig();
    python.hold();
    const installing = service.sync("selection");
    await vi.waitFor(() => expect(python.ensures).toHaveLength(1));

    const dropped = await service.setSelectedPacks([]);
    const removing = service.sync("selection", dropped);
    // `remove()` ran while the install still held the service's mutex: it is what stops the install.
    await vi.waitFor(() => expect(python.calls).toContain("remove"));

    await installing;
    await removing;
    expect(python.ensures).toEqual(["ensure:selection"]);
  });

  it("close() stops the managed Python's running install", async () => {
    const { service, python } = await pythonRig();
    await service.close();
    expect(python.calls).toEqual(["stop"]);
  });

  describe("a busy host at start (L11)", () => {
    /** The pass at start finds the host busy, and one look is armed. */
    async function busy(): Promise<PythonRig> {
      const r = await pythonRig();
      r.python.result = HOST_BUSY;
      await r.service.sync("bootstrap");
      return r;
    }

    it("looks again every 10 minutes, six times, then stops: manual only", async () => {
      const { python, timer, reasons, spawns } = await busy();
      const packageSpawns = spawns.length;
      expect(timer.pendingMs).toEqual([HOST_BUSY_LOOK_MS]);
      expect(HOST_BUSY_LOOK_MS).toBe(10 * 60_000);
      expect(HOST_BUSY_LOOKS).toBe(6);

      for (let look = 1; look <= HOST_BUSY_LOOKS; look += 1) {
        expect(timer.pending).toBe(1);
        timer.fire();
        await vi.waitFor(() => expect(looks(reasons)).toBe(look));
      }

      expect(python.ensures).toHaveLength(1 + HOST_BUSY_LOOKS);
      expect(python.ensures.every((call) => call === "ensure:bootstrap")).toBe(true);
      expect(timer.pending).toBe(0); // no seventh look
      // A look touches the prerequisite only: no package is installed again.
      expect(spawns).toHaveLength(packageSpawns);
      // Each look's change reaches clients (their list shows the state), and only as `prerequisite`.
      expect(reasons.filter((reason) => reason !== "prerequisite")).toEqual(["sync"]);
    });

    it("a look that finds the host free installs and arms nothing more", async () => {
      const { python, timer, reasons } = await busy();
      python.result = READY;
      timer.fire();
      await vi.waitFor(() => expect(looks(reasons)).toBe(1));
      expect(python.ensures).toHaveLength(2);
      expect(timer.pending).toBe(0);
    });

    it("a manual sync, a selection and close() end the wait: a look never runs on top of them", async () => {
      const manual = await busy();
      manual.python.result = READY;
      await manual.service.sync("manual");
      expect(manual.timer.pending).toBe(0);

      const deselected = await busy();
      const dropped = await deselected.service.setSelectedPacks([]);
      await deselected.service.sync("selection", dropped);
      expect(deselected.timer.pending).toBe(0);

      const closed = await busy();
      await closed.service.close();
      expect(closed.timer.pending).toBe(0);
    });

    it("a pass that is not a start arms no look, whatever it finds", async () => {
      const { service, python, timer } = await pythonRig();
      python.result = HOST_BUSY;
      await service.sync("selection");
      await service.sync("manual");
      expect(timer.pending).toBe(0);
    });
  });
});

/** How many `prerequisite` notifications a service has sent. */
function looks(reasons: string[]): number {
  return reasons.filter((reason) => reason === "prerequisite").length;
}
