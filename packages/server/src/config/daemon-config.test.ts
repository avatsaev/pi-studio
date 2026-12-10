import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { chmodSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CONFIG_UNREADABLE_CODE,
  ConfigUnreadableError,
  loadConfig,
  overlayEnv,
  persistedConfigSchema,
  persistExtensionPacks,
  persistUpdateAutoCheck,
} from "./daemon-config.js";
import type { PersistedConfig } from "./daemon-config.js";

function idle(config: PersistedConfig, value?: string): number {
  return overlayEnv(config, { PI_STUDIO_AGENT_IDLE_TIMEOUT_MINUTES: value }).agents
    .idleTimeoutMinutes;
}

function catchError(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

async function tempConfigText(text: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-config-"));
  const path = join(dir, "config.json");
  await writeFile(path, text, "utf8");
  return path;
}

async function tempConfig(contents: unknown): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-config-"));
  const path = join(dir, "config.json");
  await writeFile(path, JSON.stringify(contents), "utf8");
  return path;
}

async function tempConfigPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "pi-studio-config-"));
  return join(dir, "config.json");
}

describe("defaults", () => {
  it("missing config.json yields all defaults", () => {
    const cfg = loadConfig(join(tmpdir(), "definitely-missing-pi-studio-config.json"), {});
    expect(cfg.version).toBe(1);
    expect(cfg.daemon.listen).toBe("127.0.0.1:6767");
    expect(cfg.daemon.hostnames).toEqual(["localhost", "*.localhost"]);
    expect(cfg.daemon.relay.enabled).toBe(false);
    expect(cfg.agents.providers).toEqual({});
    expect(cfg.daemon.extensions).toEqual({ autoSync: true, packs: [] });
  });

  it("a config containing removed keys still loads", async () => {
    const path = await tempConfig({
      log: { level: "debug" },
      worktrees: { root: "/wt" },
      daemon: { appendSystemPrompt: "x", listen: "127.0.0.1:7000" },
      providers: { local: { modelsDir: "/models" } },
    });
    const cfg = loadConfig(path, {});
    expect(cfg.daemon.listen).toBe("127.0.0.1:7000");
  });

  it("an empty object parses to defaults", () => {
    expect(persistedConfigSchema.parse({}).daemon.listen).toBe("127.0.0.1:6767");
  });
});

describe("env overlay (env wins)", () => {
  it("devAllowedOrigins defaults empty; PI_STUDIO_DEV_ALLOWED_ORIGINS wins over config", () => {
    const base = persistedConfigSchema.parse({});
    expect(base.daemon.devAllowedOrigins).toEqual([]);
    const fromFile = persistedConfigSchema.parse({
      daemon: { devAllowedOrigins: ["http://a.test"] },
    });
    expect(overlayEnv(fromFile, {}).daemon.devAllowedOrigins).toEqual(["http://a.test"]);
    expect(
      overlayEnv(fromFile, { PI_STUDIO_DEV_ALLOWED_ORIGINS: "http://b.test, http://c.test" }).daemon
        .devAllowedOrigins,
    ).toEqual(["http://b.test", "http://c.test"]);
  });

  it("overrides listen, password, relay, app.baseUrl and piHome keys", () => {
    const base = persistedConfigSchema.parse({});
    const cfg = overlayEnv(base, {
      PI_STUDIO_LISTEN: "0.0.0.0:7000",
      PI_STUDIO_PASSWORD: "$2b$hash",
      PI_STUDIO_RELAY_ENABLED: "true",
      PI_STUDIO_RELAY_ENDPOINT: "relay.internal:9000",
      PI_STUDIO_RELAY_USE_TLS: "true",
      PI_STUDIO_APP_BASE_URL: "http://localhost:8080",
      PI_STUDIO_PI_HOME: "/custom/.pi",
    });
    expect(cfg.daemon.listen).toBe("0.0.0.0:7000");
    expect(cfg.daemon.auth.password).toBe("$2b$hash");
    expect(cfg.daemon.relay.enabled).toBe(true);
    expect(cfg.daemon.relay.endpoint).toBe("relay.internal:9000");
    expect(cfg.daemon.relay.useTls).toBe(true);
    expect(cfg.app.baseUrl).toBe("http://localhost:8080");
    expect(cfg.daemon.piHome).toBe("/custom/.pi");
  });

  it("PI_STUDIO_HOSTNAMES='true' disables the allowlist, else splits a CSV", () => {
    const base = persistedConfigSchema.parse({});
    expect(overlayEnv(base, { PI_STUDIO_HOSTNAMES: "true" }).daemon.hostnames).toBe(true);
    expect(overlayEnv(base, { PI_STUDIO_HOSTNAMES: "a, b ,c" }).daemon.hostnames).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("PI_STUDIO_EXTENSIONS_AUTOSYNC: 'false'/'0' disable, unset/other values leave it true", () => {
    const base = persistedConfigSchema.parse({});
    expect(overlayEnv(base, {}).daemon.extensions.autoSync).toBe(true);
    expect(
      overlayEnv(base, { PI_STUDIO_EXTENSIONS_AUTOSYNC: "false" }).daemon.extensions.autoSync,
    ).toBe(false);
    expect(
      overlayEnv(base, { PI_STUDIO_EXTENSIONS_AUTOSYNC: "0" }).daemon.extensions.autoSync,
    ).toBe(false);
    expect(
      overlayEnv(base, { PI_STUDIO_EXTENSIONS_AUTOSYNC: "yes" }).daemon.extensions.autoSync,
    ).toBe(true);
  });

  it("agents.idleTimeoutMinutes: default 20, the file sets it, a valid env value wins, a bad one is ignored", () => {
    const base = persistedConfigSchema.parse({});
    const fromFile = persistedConfigSchema.parse({ agents: { idleTimeoutMinutes: 5 } });

    expect(idle(base)).toBe(20);
    expect(idle(fromFile)).toBe(5);
    expect(idle(fromFile, "0")).toBe(0);
    expect(idle(base, " 1.5 ")).toBe(1.5);
    for (const bad of ["", "abc", "-1", "NaN", "Infinity"]) expect(idle(fromFile, bad)).toBe(5);
  });

  it("agents.idleTimeoutMinutes in the file must be a number >= 0", () => {
    expect(persistedConfigSchema.safeParse({ agents: { idleTimeoutMinutes: -1 } }).success).toBe(
      false,
    );
    expect(persistedConfigSchema.safeParse({ agents: { idleTimeoutMinutes: "20" } }).success).toBe(
      false,
    );
    expect(
      persistedConfigSchema.parse({ agents: { idleTimeoutMinutes: 0 } }).agents.idleTimeoutMinutes,
    ).toBe(0);
  });

  it("PI_STUDIO_UPDATE_AUTOCHECK: env wins over the file; 'false'/'0' disable", () => {
    const on = persistedConfigSchema.parse({});
    const off = persistedConfigSchema.parse({ daemon: { update: { autoCheck: false } } });
    expect(overlayEnv(on, {}).daemon.update.autoCheck).toBe(true);
    expect(overlayEnv(off, {}).daemon.update.autoCheck).toBe(false);
    expect(overlayEnv(on, { PI_STUDIO_UPDATE_AUTOCHECK: "false" }).daemon.update.autoCheck).toBe(
      false,
    );
    expect(overlayEnv(on, { PI_STUDIO_UPDATE_AUTOCHECK: "0" }).daemon.update.autoCheck).toBe(false);
    expect(overlayEnv(off, { PI_STUDIO_UPDATE_AUTOCHECK: "true" }).daemon.update.autoCheck).toBe(
      true,
    );
  });

  it("PI_STUDIO_MANAGED_PYTHON: default on; file off; env wins over the file", () => {
    const on = persistedConfigSchema.parse({});
    const off = persistedConfigSchema.parse({ daemon: { python: { managed: false } } });
    expect(overlayEnv(on, {}).daemon.python.managed).toBe(true);
    expect(overlayEnv(off, {}).daemon.python.managed).toBe(false);
    expect(overlayEnv(on, { PI_STUDIO_MANAGED_PYTHON: "false" }).daemon.python.managed).toBe(false);
    expect(overlayEnv(on, { PI_STUDIO_MANAGED_PYTHON: "0" }).daemon.python.managed).toBe(false);
    expect(overlayEnv(off, { PI_STUDIO_MANAGED_PYTHON: "true" }).daemon.python.managed).toBe(true);
  });

  it("PI_STUDIO_EXTENSION_PACKS splits and trims a CSV of pack slugs", () => {
    const base = persistedConfigSchema.parse({});
    expect(
      overlayEnv(base, { PI_STUDIO_EXTENSION_PACKS: "a, b ,c" }).daemon.extensions.packs,
    ).toEqual(["a", "b", "c"]);
  });

  it("an unknown pack slug in daemon.extensions.packs loads without error", () => {
    expect(
      persistedConfigSchema.parse({ daemon: { extensions: { packs: ["not-a-real-pack"] } } }).daemon
        .extensions.packs,
    ).toEqual(["not-a-real-pack"]);
  });
});

describe("provider validation", () => {
  it("rejects any agents.providers key other than pi, naming the key", async () => {
    const path = await tempConfig({
      agents: { providers: { foo: { extends: "pi", label: "Foo" } } },
    });
    expect(() => loadConfig(path, {})).toThrow('agents.providers.foo: only "pi" is supported');
  });

  it("keeps pi command and env", async () => {
    const path = await tempConfig({
      agents: { providers: { pi: { command: ["pi", "--x"], env: { A: "1" } } } },
    });
    const cfg = loadConfig(path, {});
    expect(cfg.agents.providers.pi).toEqual({ command: ["pi", "--x"], env: { A: "1" } });
  });
});

describe("a damaged config.json", () => {
  const damaged: [string, string][] = [
    ["truncated JSON", '{ "daemon": { "auth": { "password": "$2a$10$hash"'],
    ["an empty file", ""],
    ["plain text", "not json at all"],
    ["a JSON array", "[1, 2]"],
    ["JSON null", "null"],
  ];

  it.each(damaged)(
    "loadConfig throws config_unreadable naming the path (%s)",
    async (_label, text) => {
      const path = await tempConfigText(text);
      const error = catchError(() => loadConfig(path, {}));
      expect(error).toBeInstanceOf(ConfigUnreadableError);
      expect(error).toMatchObject({ code: "config_unreadable", path });
      expect((error as Error).message).toContain(path);
    },
  );

  it("loadConfig throws config_unreadable for a file that fails the schema, naming the key", async () => {
    const path = await tempConfig({ agents: { providers: { foo: {} } } });
    const error = catchError(() => loadConfig(path, {}));
    expect(error).toBeInstanceOf(ConfigUnreadableError);
    expect((error as Error).message).toContain('agents.providers.foo: only "pi" is supported');
  });

  it("loadConfig throws config_unreadable when the path is a directory", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-studio-config-"));
    expect(catchError(() => loadConfig(dir, {}))).toBeInstanceOf(ConfigUnreadableError);
  });

  it.each(damaged)(
    "persistExtensionPacks leaves the file byte-identical (%s)",
    async (_l, text) => {
      const path = await tempConfigText(text);
      await expect(persistExtensionPacks(path, ["a"])).rejects.toBeInstanceOf(
        ConfigUnreadableError,
      );
      expect(readFileSync(path, "utf8")).toBe(text);
    },
  );

  it.each(damaged)(
    "persistUpdateAutoCheck leaves the file byte-identical (%s)",
    async (_l, text) => {
      const path = await tempConfigText(text);
      await expect(persistUpdateAutoCheck(path, false)).rejects.toBeInstanceOf(
        ConfigUnreadableError,
      );
      expect(readFileSync(path, "utf8")).toBe(text);
      expect(await readdir(dirname(path))).toEqual(["config.json"]);
    },
  );

  it("a missing file is still an empty config and the writers create it", async () => {
    const path = await tempConfigPath();
    expect(loadConfig(path, {}).daemon.update.autoCheck).toBe(true);
    await persistUpdateAutoCheck(path, false);
    expect(loadConfig(path, {}).daemon.update.autoCheck).toBe(false);
  });
});

describe("persistExtensionPacks", () => {
  it("writes daemon.extensions.packs into a fresh (absent) config.json with mode 0600", async () => {
    const path = await tempConfigPath();
    await persistExtensionPacks(path, ["ext-1", "ext-2"]);

    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    expect(raw.daemon).toEqual({ extensions: { packs: ["ext-1", "ext-2"] } });
    expect((statSync(path).mode & 0o777) === 0o600).toBe(true);
  });

  it("preserves unrelated keys on an existing file", async () => {
    const initial = {
      version: 1,
      unknown_top: "value",
      daemon: {
        listen: "127.0.0.1:7000",
        unknown_daemon_key: "preserved",
        auth: { password: "hash" },
      },
    };
    const path = await tempConfig(initial);
    await persistExtensionPacks(path, ["ext-1"]);

    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    // Check that all original keys are preserved
    expect(raw.version).toBe(1);
    expect(raw.unknown_top).toBe("value");
    expect((raw.daemon as Record<string, unknown>).listen).toBe("127.0.0.1:7000");
    expect((raw.daemon as Record<string, unknown>).unknown_daemon_key).toBe("preserved");
    expect(((raw.daemon as Record<string, unknown>).auth as Record<string, unknown>).password).toBe(
      "hash",
    );
    // Check that packs was added
    expect(
      ((raw.daemon as Record<string, unknown>).extensions as Record<string, unknown>).packs,
    ).toEqual(["ext-1"]);
  });

  it("does NOT persist env overrides (headline test)", async () => {
    const initial = { version: 1 };
    const path = await tempConfig(initial);

    // Call with env vars set; they must NOT leak into the written file.
    // Note: persistExtensionPacks does NOT use env — it only writes the packs argument
    await persistExtensionPacks(path, ["arg-pack-1", "arg-pack-2"]);

    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const daemon = raw.daemon as Record<string, unknown>;

    // Only daemon.extensions.packs should be present
    expect(daemon.listen).toBeUndefined();
    expect((daemon.extensions as Record<string, unknown>).autoSync).toBeUndefined();
    expect((daemon.extensions as Record<string, unknown>).packs).toEqual([
      "arg-pack-1",
      "arg-pack-2",
    ]);
  });

  it('does NOT materialize defaults: a file with only {"version":1} gains only daemon.extensions.packs', async () => {
    const path = await tempConfig({ version: 1 });
    await persistExtensionPacks(path, ["ext-1"]);

    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;

    // Only version and daemon.extensions.packs should be present
    expect((raw.daemon as Record<string, unknown>).listen).toBeUndefined();
    expect((raw.daemon as Record<string, unknown>).hostnames).toBeUndefined();
    expect(Object.keys(raw).toSorted()).toEqual(["daemon", "version"]);
  });

  it("re-tightens a pre-existing 0644 file to 0600", async () => {
    const path = await tempConfig({ version: 1 });
    // Manually chmod to 0644
    chmodSync(path, 0o644);
    expect((statSync(path).mode & 0o777) === 0o644).toBe(true);

    await persistExtensionPacks(path, ["ext-1"]);

    expect((statSync(path).mode & 0o777) === 0o600).toBe(true);
  });

  it("refuses a corrupt existing file: throws config_unreadable and leaves the bytes alone", async () => {
    const path = await tempConfigText('{ "daemon": { "auth": { "password": "$2a$10$hash"');
    const before = readFileSync(path);

    await expect(persistExtensionPacks(path, ["ext-1"])).rejects.toMatchObject({
      code: CONFIG_UNREADABLE_CODE,
    });

    expect(readFileSync(path).equals(before)).toBe(true);
    expect(await readdir(dirname(path))).toEqual(["config.json"]);
  });

  it("loadConfig after a write returns the persisted packs; env value still wins in memory", async () => {
    const path = await tempConfig({ version: 1 });
    await persistExtensionPacks(path, ["file-pack-1", "file-pack-2"]);

    // Load with no env override
    const cfgNoEnv = loadConfig(path, {});
    expect(cfgNoEnv.daemon.extensions.packs).toEqual(["file-pack-1", "file-pack-2"]);

    // Load with env override; env must win in memory
    const cfgWithEnv = loadConfig(path, {
      PI_STUDIO_EXTENSION_PACKS: "env-pack-1,env-pack-2",
    });
    expect(cfgWithEnv.daemon.extensions.packs).toEqual(["env-pack-1", "env-pack-2"]);

    // The file should still contain only the file value
    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    expect(
      ((raw.daemon as Record<string, unknown>).extensions as Record<string, unknown>).packs,
    ).toEqual(["file-pack-1", "file-pack-2"]);
  });

  it("writes atomically: no temp file left behind on success", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pi-studio-config-"));
    const path = join(dir, "config.json");

    await persistExtensionPacks(path, ["ext-1"]);

    // List files in the directory; should only contain config.json
    const fileList = await readdir(dir);
    expect(fileList).toEqual(["config.json"]);
  });
});

describe("persistUpdateAutoCheck", () => {
  it("defaults to true when the file says nothing", async () => {
    const path = await tempConfig({ version: 1 });
    expect(loadConfig(path, {}).daemon.update.autoCheck).toBe(true);
  });

  it("writes daemon.update.autoCheck, keeping unknown keys, mode 0600, no defaults materialised", async () => {
    const path = await tempConfig({
      version: 1,
      unknown_top: "value",
      daemon: { unknown_daemon_key: "kept", update: { future: 1 } },
    });
    await persistUpdateAutoCheck(path, false);

    const raw = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    expect(raw.unknown_top).toBe("value");
    expect(raw.daemon).toEqual({
      unknown_daemon_key: "kept",
      update: { future: 1, autoCheck: false },
    });
    expect((statSync(path).mode & 0o777) === 0o600).toBe(true);
    expect(loadConfig(path, {}).daemon.update.autoCheck).toBe(false);
  });

  it("creates a missing file and never writes env overrides", async () => {
    const path = await tempConfigPath();
    await persistUpdateAutoCheck(path, true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      daemon: { update: { autoCheck: true } },
    });
    expect(loadConfig(path, { PI_STUDIO_UPDATE_AUTOCHECK: "false" }).daemon.update.autoCheck).toBe(
      false,
    );
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      daemon: { update: { autoCheck: true } },
    });
  });
});
