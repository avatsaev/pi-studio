/**
 * `pi_packages_*` RPC-level tests: real text frames through `HandlerRegistry`, the same harness as
 * `skills-rpc.test.ts`, so the request guards, the answer shape (no skill list) and the
 * broadcast-before-response ordering are exercised as a client sees them.
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  piPackagesInstallResponseSchema,
  piPackagesListResponseSchema,
  piPackagesSetEnabledResponseSchema,
} from "@av-pi-studio/protocol";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import { silentLogger } from "../logging/logger.js";
import { HandlerRegistry, routeTextFrame } from "../ws/router.js";
import type { Session } from "../ws/session.js";

const BOOTSTRAP_HOME = await mkdtemp(join(tmpdir(), "pi-studio-pi-packages-rpc-bootstrap-"));
const originalHome = process.env.HOME;
const originalPiDir = process.env.PI_CODING_AGENT_DIR;
process.env.HOME = BOOTSTRAP_HOME;
process.env.PI_CODING_AGENT_DIR = join(BOOTSTRAP_HOME, "agent");

// Dynamic import: `pi-sdk.js` imports Pi, whose import has home-directory side effects, so the
// environment above must be set first (same pattern as `skills-rpc.test.ts`).
const { ResourceService } = await import("./resource-service.js");
const { registerPiPackagesHandlers } = await import("./pi-packages-rpc.js");
const { FileWatchService } = await import("../files/file-watch-service.js");

const watchServices: InstanceType<typeof FileWatchService>[] = [];

afterEach(() => {
  for (const service of watchServices.splice(0)) service.close();
});

afterAll(async () => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalPiDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalPiDir;
  await rm(BOOTSTRAP_HOME, { recursive: true, force: true });
});

interface Fixture {
  home: string;
  agentDir: string;
  config: PersistedConfig;
}

async function buildFixture(): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "pi-studio-pi-packages-rpc-"));
  const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pihome") } });
  const agentDir = effectivePiHomeKey(config);
  await mkdir(agentDir, { recursive: true });
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  return { home, agentDir, config };
}

async function writeLocalPackage(root: string): Promise<void> {
  await mkdir(join(root, "skills", "gamma"), { recursive: true });
  await writeFile(
    join(root, "skills", "gamma", "SKILL.md"),
    "---\nname: gamma-skill\ndescription: gamma\n---\n\nBody.\n",
    "utf8",
  );
}

type FakeSession = Session & { sent: unknown[] };

/** What a session receives: a `session` envelope around one message. */
const envelopeSchema = z.object({ message: z.object({ type: z.string() }).passthrough() });

function fakeSession(): FakeSession {
  const sent: unknown[] = [];
  return { sent, send: (env: unknown) => sent.push(env) } as unknown as FakeSession;
}

function boot(
  fixture: Fixture,
  spawn?: ConstructorParameters<typeof ResourceService>[0]["spawn"],
): { registry: HandlerRegistry; sessions: FakeSession[] } {
  const sessions: FakeSession[] = [];
  const registry = new HandlerRegistry();
  const fileWatchService = new FileWatchService({ coalesceMs: 10 });
  watchServices.push(fileWatchService);
  const service = new ResourceService({
    config: fixture.config,
    fileWatchService,
    broadcast: (targets, message) => {
      for (const s of targets) s.send({ type: "session", message });
    },
    getActiveSessions: () => sessions,
    logger: silentLogger(),
    externalDebounceMs: 30,
    spawn,
    studioHome: join(fixture.home, ".pi-studio"),
  });
  registerPiPackagesHandlers(registry, { service, logger: silentLogger() });
  return { registry, sessions };
}

async function dispatch(
  registry: HandlerRegistry,
  message: Record<string, unknown>,
  session: FakeSession = fakeSession(),
): Promise<unknown> {
  await routeTextFrame(
    session,
    JSON.stringify({ type: "session", message: { requestId: "r1", ...message } }),
    registry,
  );
  return envelopeSchema.parse(session.sent.at(-1)).message;
}

describe("pi_packages_list_request", () => {
  it("lists the packages with what Pi loads from them, and no skill list", async () => {
    const fixture = await buildFixture();
    const root = join(fixture.home, "pkgs", "gamma-pkg");
    await writeLocalPackage(root);
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [root] }),
      "utf8",
    );
    const { registry } = boot(fixture);

    const raw = await dispatch(registry, { type: "pi_packages_list_request" });
    const answer = piPackagesListResponseSchema.parse(raw);
    expect(answer.ok).toBe(true);
    expect(raw).not.toHaveProperty("skills");
    expect(answer.packages).toEqual([
      expect.objectContaining({
        source: root,
        kind: "local",
        enabled: true,
        resources: { extensions: 0, skills: 1, prompts: 0, themes: 0 },
      }),
    ]);
  });
});

describe("pi_packages_install_request", () => {
  it("installs a pasted command and broadcasts skills_changed to every session before answering", async () => {
    const fixture = await buildFixture();
    const calls: string[][] = [];
    const { registry, sessions } = boot(fixture, async ({ command }) => {
      calls.push(command);
      return { exitCode: 0, stderr: "" };
    });
    const caller = fakeSession();
    sessions.push(caller);

    const answer = piPackagesInstallResponseSchema.parse(
      await dispatch(
        registry,
        { type: "pi_packages_install_request", source: "pi install npm:pi-deltabox" },
        caller,
      ),
    );
    expect(answer.ok).toBe(true);
    expect(calls[0]?.slice(-2)).toEqual(["install", "npm:pi-deltabox"]);

    const types = caller.sent.map((env) => envelopeSchema.parse(env).message.type);
    expect(types).toEqual(["skills_changed", "pi_packages_install_response"]);
  });

  it("answers a request without a string source as a domain error, spawning nothing", async () => {
    const fixture = await buildFixture();
    const { registry } = boot(fixture, () => {
      throw new Error("must not spawn");
    });

    const answer = piPackagesInstallResponseSchema.parse(
      await dispatch(registry, { type: "pi_packages_install_request", source: 42 }),
    );
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/invalid request/);
  });
});

describe("pi_packages_set_enabled_request", () => {
  it("switches a package off through the wire and writes the off entry", async () => {
    const fixture = await buildFixture();
    const root = join(fixture.home, "pkgs", "gamma-pkg");
    await writeLocalPackage(root);
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [root] }),
      "utf8",
    );
    const { registry } = boot(fixture);

    const answer = piPackagesSetEnabledResponseSchema.parse(
      await dispatch(registry, {
        type: "pi_packages_set_enabled_request",
        source: root,
        enabled: false,
      }),
    );
    expect(answer.ok).toBe(true);
    expect(answer.packages[0]?.enabled).toBe(false);
    const settings = z
      .object({ packages: z.array(z.unknown()) })
      .parse(JSON.parse(await readFile(join(fixture.agentDir, "settings.json"), "utf8")));
    expect(settings.packages).toEqual([
      { source: root, extensions: [], skills: [], prompts: [], themes: [] },
    ]);
  });

  it("answers a non-boolean enabled as a domain error", async () => {
    const fixture = await buildFixture();
    const { registry } = boot(fixture);

    const answer = piPackagesSetEnabledResponseSchema.parse(
      await dispatch(registry, {
        type: "pi_packages_set_enabled_request",
        source: "npm:x",
        enabled: "no",
      }),
    );
    expect(answer.ok).toBe(false);
    expect(answer.error).toMatch(/invalid request/);
  });
});
