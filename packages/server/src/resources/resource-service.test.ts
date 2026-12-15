/**
 * Isolated-HOME integration tests for `ResourceService` (sprint-075/task-004). Mirrors
 * `skill-catalog.test.ts`'s bootstrap pattern (`process.env.HOME`/`PI_CODING_AGENT_DIR` set to a
 * throwaway temp dir before a dynamic `import()` of the module under test), plus
 * `file-watch-service.test.ts`'s real-fs + `vi.waitFor` style for the watcher/debounce tests.
 * Real `fs`, no mocked readers; the real `~/.pi-studio`/`~/.agents` are never touched.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { effectivePiHomeKey } from "../extensions/extensions-state.js";
import { silentLogger } from "../logging/logger.js";
import { isAlive, killQuietly, readPid } from "../test-support/process-probe.js";
import { createLimiter } from "../util/concurrency.js";

const BOOTSTRAP_HOME = await mkdtemp(join(tmpdir(), "pi-studio-resource-service-bootstrap-"));
process.env.HOME = BOOTSTRAP_HOME;
process.env.PI_CODING_AGENT_DIR = join(BOOTSTRAP_HOME, "agent");

// Dynamic import, deliberately: `resource-service.js` pulls in `pi-sdk.js`, which eagerly imports
// `@earendil-works/pi-coding-agent` — a module with home-directory-dependent side effects at
// import time. The bootstrap env vars above must be in place *before* that import runs, which a
// static top-of-file import cannot guarantee (mirrors `skill-catalog.test.ts`'s same pattern).
const { ResourceService } = await import("./resource-service.js");
const { FileWatchService } = await import("../files/file-watch-service.js");

let originalHome: string | undefined;
let originalPiDir: string | undefined;
let originalXdgState: string | undefined;

beforeEach(() => {
  originalHome = process.env.HOME;
  originalPiDir = process.env.PI_CODING_AGENT_DIR;
  originalXdgState = process.env.XDG_STATE_HOME;
  delete process.env.XDG_STATE_HOME;
});

afterEach(() => {
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalPiDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalPiDir;
  if (originalXdgState === undefined) delete process.env.XDG_STATE_HOME;
  else process.env.XDG_STATE_HOME = originalXdgState;
  for (const service of watchServices.splice(0)) service.close();
});

afterAll(async () => {
  await rm(BOOTSTRAP_HOME, { recursive: true, force: true });
});

const watchServices: InstanceType<typeof FileWatchService>[] = [];

/** Fast but real: production uses 500 ms, tests use a much shorter window so the watcher/fold
 *  assertions below run quickly while staying genuinely event-driven. */
const TEST_DEBOUNCE_MS = 40;

/** A genuine wall-clock wait — deliberately, not fake timers: the watcher/fold behavior under
 *  test spans real `fs.watch` events and `proper-lockfile`-backed disk writes (`SettingsManager`),
 *  neither of which a mocked clock drives. Mirrors `file-watch-service.test.ts`'s own real-timer
 *  settle-window checks for the same reason. */
function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

function makeWatchService(): InstanceType<typeof FileWatchService> {
  const service = new FileWatchService({ coalesceMs: 10 });
  watchServices.push(service);
  return service;
}

interface BroadcastCall {
  type: string;
  reason: string;
}

function makeBroadcastRecorder(): {
  calls: BroadcastCall[];
  broadcast: (sessions: Iterable<unknown>, message: unknown) => void;
} {
  const calls: BroadcastCall[] = [];
  return {
    calls,
    broadcast: (_sessions: Iterable<unknown>, message: unknown) => {
      calls.push(message as BroadcastCall);
    },
  };
}

interface Fixture {
  home: string;
  agentDir: string;
  config: PersistedConfig;
  /** `$PI_STUDIO_HOME` — preview's scratch root (task-003), kept separate from `home` ($HOME) so
   *  a `<studioHome>/tmp/preview-*` assertion can't be confused with `~/.agents`. */
  studioHome: string;
}

/** A fresh isolated `$HOME`/pi-home pair, `agentDir` derived the same way production does
 *  (`effectivePiHomeKey`), with `process.env.HOME`/`PI_CODING_AGENT_DIR` pointed at it — required
 *  because `ResourceService`'s `~/.agents/skills` resolution (via Pi's own `getHomeDir()`) reads
 *  the environment, not an injected parameter. */
async function buildFixture(): Promise<Fixture> {
  const home = await mkdtemp(join(tmpdir(), "pi-studio-resource-service-"));
  const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pihome") } });
  const agentDir = effectivePiHomeKey(config);
  await mkdir(agentDir, { recursive: true });
  process.env.HOME = home;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  return { home, agentDir, config, studioHome: join(home, "studio") };
}

function skillMd(name: string): string {
  return `---\nname: ${name}\ndescription: ${name} description\n---\n\nBody for ${name}.\n`;
}

async function writeSkill(dir: string, name: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), skillMd(name), "utf8");
}

async function readSettings(agentDir: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(agentDir, "settings.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

/** A real local git repo (not bare) under `<home>/fixture-repo.git` — the `.git` suffix makes
 *  the `file://` URL classify as `skills_repo` via `GIT_SUFFIX_URL_RE` (`source-detect.ts`);
 *  `git clone file://…` works against a non-bare repo's `.git` directory the same as any other
 *  local transport. Two valid skills (`alpha`, `beta`) plus one `SKILL.md` with no description
 *  (invalid — task-003 acceptance #1). Returns the `file://` clone URL. */
function makeGitRepoFixture(home: string): string {
  const repoDir = join(home, "fixture-repo.git");
  mkdirSync(repoDir, { recursive: true });
  const git = (...args: string[]): void => {
    execFileSync("git", args, { cwd: repoDir, stdio: "ignore" });
  };
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  mkdirSync(join(repoDir, "skills", "alpha"), { recursive: true });
  writeFileSync(join(repoDir, "skills", "alpha", "SKILL.md"), skillMd("alpha-skill"), "utf8");
  mkdirSync(join(repoDir, "skills", "beta"), { recursive: true });
  writeFileSync(join(repoDir, "skills", "beta", "SKILL.md"), skillMd("beta-skill"), "utf8");
  mkdirSync(join(repoDir, "skills", "broken"), { recursive: true });
  writeFileSync(
    join(repoDir, "skills", "broken", "SKILL.md"),
    "---\nname: broken\n---\n\nNo description.\n",
    "utf8",
  );
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  return `file://${repoDir}`;
}

function makeService(
  fixture: Fixture,
  overrides: Partial<{
    broadcast: (sessions: Iterable<unknown>, message: unknown) => void;
    getActiveSessions: () => Iterable<unknown>;
    spawn: ConstructorParameters<typeof ResourceService>[0]["spawn"];
    piPackagesLock: ConstructorParameters<typeof ResourceService>[0]["piPackagesLock"];
  }> = {},
): InstanceType<typeof ResourceService> {
  const { broadcast } = overrides.broadcast
    ? { broadcast: overrides.broadcast }
    : makeBroadcastRecorder();
  return new ResourceService({
    config: fixture.config,
    fileWatchService: makeWatchService(),
    broadcast: broadcast as never,
    getActiveSessions: overrides.getActiveSessions ?? (() => []),
    logger: silentLogger(),
    externalDebounceMs: TEST_DEBOUNCE_MS,
    spawn: overrides.spawn,
    studioHome: fixture.studioHome,
    piPackagesLock: overrides.piPackagesLock,
  });
}

describe("ResourceService.setEnabled — top-level skill (acceptance #1)", () => {
  it("disabling an agents_dir skill writes -skills/<name>/SKILL.md; re-enabling replaces it with +…", async () => {
    const fixture = await buildFixture();
    const betaDir = join(fixture.home, ".agents", "skills", "beta");
    await writeSkill(betaDir, "beta-skill");
    const betaPath = join(betaDir, "SKILL.md");

    const { calls, broadcast } = makeBroadcastRecorder();
    const service = new ResourceService({
      config: fixture.config,
      fileWatchService: makeWatchService(),
      broadcast,
      getActiveSessions: () => [],
      logger: silentLogger(),
      externalDebounceMs: TEST_DEBOUNCE_MS,
    });

    const off = await service.setEnabled(betaPath, false);
    expect(off.ok).toBe(true);
    expect(off.skills.find((s) => s.path === betaPath)?.enabled).toBe(false);
    expect((await readSettings(fixture.agentDir)).skills).toEqual(["-skills/beta/SKILL.md"]);

    const on = await service.setEnabled(betaPath, true);
    expect(on.ok).toBe(true);
    expect(on.skills.find((s) => s.path === betaPath)?.enabled).toBe(true);
    // Replaced, never duplicated.
    expect((await readSettings(fixture.agentDir)).skills).toEqual(["+skills/beta/SKILL.md"]);

    expect(calls).toEqual([
      { type: "skills_changed", reason: "mutation" },
      { type: "skills_changed", reason: "mutation" },
    ]);
  });
});

describe("ResourceService.setEnabled — package skill (amended acceptance #2)", () => {
  it("toggling off upgrades the entry to object form; re-enabling writes +…, staying object form (no collapse)", async () => {
    const fixture = await buildFixture();
    const packageRoot = join(fixture.home, "pkgs", "fake-pkg");
    await writeSkill(join(packageRoot, "skills", "gamma"), "gamma-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [packageRoot] }),
      "utf8",
    );
    const gammaPath = join(packageRoot, "skills", "gamma", "SKILL.md");

    const service = makeService(fixture);

    const off = await service.setEnabled(gammaPath, false);
    expect(off.ok).toBe(true);
    expect(off.skills.find((s) => s.path === gammaPath)?.enabled).toBe(false);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: packageRoot, skills: ["-skills/gamma/SKILL.md"] },
    ]);

    const on = await service.setEnabled(gammaPath, true);
    expect(on.ok).toBe(true);
    expect(on.skills.find((s) => s.path === gammaPath)?.enabled).toBe(true);
    // Amended acceptance criterion (task-002's deviation note): re-enabling writes `+…` exactly as
    // `pi config` does — the entry stays object form, it never collapses back to a bare string.
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: packageRoot, skills: ["+skills/gamma/SKILL.md"] },
    ]);
  });
});

describe("ResourceService.setEnabled — errors", () => {
  it("an unknown path answers not_found and echoes the current list", async () => {
    const fixture = await buildFixture();
    await writeSkill(join(fixture.agentDir, "skills", "alpha"), "alpha-skill");
    const service = makeService(fixture);

    const result = await service.setEnabled(
      join(fixture.agentDir, "skills", "missing", "SKILL.md"),
      false,
    );
    expect(result.ok).toBe(false);
    expect(result.error).toBe("not_found");
    expect(result.skills.some((s) => s.name === "alpha-skill")).toBe(true);
  });

  it("list() and setEnabled() both answer settings_unreadable for a corrupt settings.json, never rewriting it", async () => {
    const fixture = await buildFixture();
    await writeFile(join(fixture.agentDir, "settings.json"), "{not valid json", "utf8");
    const before = await readFile(join(fixture.agentDir, "settings.json"), "utf8");
    const service = makeService(fixture);

    const listResult = await service.list();
    expect(listResult).toEqual({
      ok: false,
      error: "settings_unreadable",
      skills: [],
      packages: [],
    });

    const setResult = await service.setEnabled("/nonexistent/SKILL.md", true);
    expect(setResult).toEqual({
      ok: false,
      error: "settings_unreadable",
      skills: [],
      packages: [],
    });

    expect(await readFile(join(fixture.agentDir, "settings.json"), "utf8")).toBe(before);
  });
});

describe("ResourceService — watcher (sprint-075/task-004)", () => {
  it('an external edit to settings.json yields exactly one skills_changed("external")', async () => {
    const fixture = await buildFixture();
    await writeSkill(join(fixture.agentDir, "skills", "alpha"), "alpha-skill");
    const { calls, broadcast } = makeBroadcastRecorder();
    const service = new ResourceService({
      config: fixture.config,
      fileWatchService: makeWatchService(),
      broadcast,
      getActiveSessions: () => [],
      logger: silentLogger(),
      externalDebounceMs: TEST_DEBOUNCE_MS,
    });

    // Starts the watcher — "on the first skills_* RPC".
    await service.list();

    // An edit this service did NOT make itself.
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ skills: [] }),
      "utf8",
    );

    await vi.waitFor(() => expect(calls).toHaveLength(1), { timeout: 2000 });
    expect(calls[0]).toEqual({ type: "skills_changed", reason: "external" });

    // Settle well past the debounce window; still exactly one push.
    await sleep(TEST_DEBOUNCE_MS * 4);
    expect(calls).toHaveLength(1);
  });

  it("a burst of external edits inside the debounce window collapses to one push", async () => {
    const fixture = await buildFixture();
    await writeSkill(join(fixture.agentDir, "skills", "alpha"), "alpha-skill");
    const { calls, broadcast } = makeBroadcastRecorder();
    const service = new ResourceService({
      config: fixture.config,
      fileWatchService: makeWatchService(),
      broadcast,
      getActiveSessions: () => [],
      logger: silentLogger(),
      externalDebounceMs: TEST_DEBOUNCE_MS,
    });
    await service.list();

    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ skills: [] }),
      "utf8",
    );
    await sleep(TEST_DEBOUNCE_MS / 4);
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ skills: ["+x"] }),
      "utf8",
    );

    await vi.waitFor(() => expect(calls.length).toBeGreaterThanOrEqual(1), { timeout: 2000 });
    await sleep(TEST_DEBOUNCE_MS * 4);
    expect(calls).toHaveLength(1);
  });

  it("an fs event landing within the debounce of the service's own write folds into the mutation broadcast — no extra external push", async () => {
    const fixture = await buildFixture();
    const betaDir = join(fixture.home, ".agents", "skills", "beta");
    await writeSkill(betaDir, "beta-skill");
    const betaPath = join(betaDir, "SKILL.md");
    const { calls, broadcast } = makeBroadcastRecorder();
    const service = new ResourceService({
      config: fixture.config,
      fileWatchService: makeWatchService(),
      broadcast,
      getActiveSessions: () => [],
      logger: silentLogger(),
      externalDebounceMs: TEST_DEBOUNCE_MS,
    });

    const result = await service.setEnabled(betaPath, false);
    expect(result.ok).toBe(true);
    expect(calls).toEqual([{ type: "skills_changed", reason: "mutation" }]);

    // Give the watcher's own coalescing plus this service's debounce window plenty of room to
    // have fired a stray "external" push if the own-write fold were broken.
    await sleep(TEST_DEBOUNCE_MS * 6);
    expect(calls).toEqual([{ type: "skills_changed", reason: "mutation" }]);
  });
});

describe("ResourceService — queue, spawn, mutation tail (sprint-076/task-003)", () => {
  it("two queued mutations run strictly in submission order; a concurrent setEnabled isn't blocked by the queue", async () => {
    const fixture = await buildFixture();
    const betaDir = join(fixture.home, ".agents", "skills", "beta");
    await writeSkill(betaDir, "beta-skill");
    const betaPath = join(betaDir, "SKILL.md");
    const service = makeService(fixture);

    const order: string[] = [];
    const { promise: firstGate, resolve: releaseFirst } = Promise.withResolvers<void>();

    const first = service.enqueueMutation("remove", "skills_repo", "first", async (ctx) => {
      order.push("first-start");
      await firstGate;
      order.push("first-end");
      return { ok: true, target: ctx.agentDir };
    });
    const second = service.enqueueMutation("remove", "skills_repo", "second", async () => {
      order.push("second-start");
      order.push("second-end");
      return { ok: true };
    });

    // `setEnabled` bypasses the queue entirely (D21) — it must settle while the first mutation is
    // still blocked on `firstGate`, proving it never waits behind the FIFO.
    const toggleResult = await service.setEnabled(betaPath, false);
    expect(toggleResult.ok).toBe(true);
    expect(order).toEqual(["first-start"]); // `second` hasn't started yet — proves FIFO ordering.

    releaseFirst();
    await Promise.all([first, second]);
    expect(order).toEqual(["first-start", "first-end", "second-start", "second-end"]);
  });

  it("a timed-out spawn returns error:'timeout' and the queue proceeds to the next mutation", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: null, stderr: "stuck", timedOut: true }),
    });

    const outcome = await service.runSpawn(["pi", "install", "npm:x"], {}, 1000);
    expect(outcome).toEqual({ ok: false, error: "timeout", exitCode: null, stderr: "stuck" });

    // The queue isn't wedged by the prior timeout — a subsequent queued mutation still runs.
    const next = await service.enqueueMutation("remove", "skills_repo", "next", async () => ({
      ok: true,
    }));
    expect(next.ok).toBe(true);
  });

  it("enqueueMutation logs the redacted source and broadcasts+re-lists even on failure", async () => {
    const fixture = await buildFixture();
    const { calls, broadcast } = makeBroadcastRecorder();
    const service = makeService(fixture, { broadcast });

    const result = await service.enqueueMutation(
      "remove",
      "skills_repo",
      "git:https://user:tok@host/r?access_token=x",
      async () => ({ ok: false, error: "remove_failed", stderr: "boom" }),
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe("remove_failed");
    expect(calls).toEqual([{ type: "skills_changed", reason: "mutation" }]);
  });
});

describe("ResourceService.remove — remove-by-path (sprint-076/task-004)", () => {
  it("removes a symlinked skill by unlinking the link only, leaving its target directory intact", async () => {
    const fixture = await buildFixture();
    const linkTarget = join(fixture.home, "link-target");
    await writeSkill(linkTarget, "linked-skill");
    const linkPath = join(fixture.agentDir, "skills", "linked");
    await mkdir(join(fixture.agentDir, "skills"), { recursive: true });
    await symlink(linkTarget, linkPath, "dir");
    const skillPath = join(linkPath, "SKILL.md");
    const service = makeService(fixture);

    const result = await service.remove(skillPath);
    expect(result.ok).toBe(true);
    expect(result.skills.find((s) => s.name === "linked-skill")).toBeUndefined();

    await expect(readFile(join(linkTarget, "SKILL.md"), "utf8")).resolves.toContain("linked-skill");
  });

  it("lock-tracked removal spawns `skills remove -g -y <name>` without -a; the row disappears", async () => {
    const fixture = await buildFixture();
    const betaDir = join(fixture.home, ".agents", "skills", "beta");
    await writeSkill(betaDir, "beta-skill");
    const betaPath = join(betaDir, "SKILL.md");
    const lockPath = join(fixture.home, ".agents", ".skill-lock.json");
    await mkdir(join(fixture.home, ".agents"), { recursive: true });
    await writeFile(
      lockPath,
      JSON.stringify({ version: 3, skills: { "beta-skill": { source: "owner/repo" } } }),
      "utf8",
    );

    const calls: { command: string[]; env: Record<string, string> }[] = [];
    const service = makeService(fixture, {
      spawn: async ({ command, env }) => {
        calls.push({ command, env: env as Record<string, string> });
        await rm(betaDir, { recursive: true, force: true });
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.remove(betaPath);
    expect(result.ok).toBe(true);
    expect(result.skills.find((s) => s.name === "beta-skill")).toBeUndefined();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toEqual(expect.arrayContaining(["remove", "-g", "-y", "beta-skill"]));
    expect(calls[0]?.command).not.toContain("-a");
    expect(calls[0]?.env.PI_CODING_AGENT_DIR).toBe(fixture.agentDir);
  });

  it("removes a settings_path entry from settings.skills, leaving its files on disk", async () => {
    const fixture = await buildFixture();
    const standaloneDir = join(fixture.home, "extra", "standalone");
    await writeSkill(standaloneDir, "standalone-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ skills: [standaloneDir] }),
      "utf8",
    );
    const skillPath = join(standaloneDir, "SKILL.md");
    const service = makeService(fixture);

    const result = await service.remove(skillPath);
    expect(result.ok).toBe(true);
    expect(result.skills.find((s) => s.name === "standalone-skill")).toBeUndefined();

    const settings = await readSettings(fixture.agentDir);
    expect(settings.skills).toEqual([]);
    await expect(readFile(skillPath, "utf8")).resolves.toContain("standalone-skill");
  });

  it("removing a skill provided by a registered PARENT folder drops that folder entry (siblings go with it)", async () => {
    const fixture = await buildFixture();
    const root = join(fixture.home, "hostroot");
    await writeSkill(join(root, "one"), "one-skill");
    await writeSkill(join(root, "two"), "two-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ skills: [root, "-hostroot-unrelated"] }),
      "utf8",
    );
    const service = makeService(fixture);

    const result = await service.remove(join(root, "one", "SKILL.md"));
    expect(result.ok).toBe(true);
    expect(result.skills.some((s) => s.name === "one-skill" || s.name === "two-skill")).toBe(false);
    expect((await readSettings(fixture.agentDir)).skills).toEqual(["-hostroot-unrelated"]);
    await expect(readFile(join(root, "two", "SKILL.md"), "utf8")).resolves.toContain("two-skill");
  });

  it("refuses and leaves untouched a dir whose realpath escapes its origin root via a symlinked ancestor", async () => {
    const fixture = await buildFixture();
    const outsideDir = join(fixture.home, "outside-root");
    await writeSkill(join(outsideDir, "escaped"), "escaped-skill");
    await mkdir(join(fixture.agentDir, "skills"), { recursive: true });
    await symlink(outsideDir, join(fixture.agentDir, "skills", "trap"), "dir");
    const skillPath = join(fixture.agentDir, "skills", "trap", "escaped", "SKILL.md");
    const service = makeService(fixture);

    const result = await service.remove(skillPath);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("not_removable");
    expect(result.skills.find((s) => s.name === "escaped-skill")).toBeDefined();

    await expect(readFile(skillPath, "utf8")).resolves.toContain("escaped-skill");
  });

  it("a package row's own path answers not_removable", async () => {
    const fixture = await buildFixture();
    const packageRoot = join(fixture.home, "pkgs", "fake-pkg");
    await writeSkill(join(packageRoot, "skills", "gamma"), "gamma-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [packageRoot] }),
      "utf8",
    );
    const skillPath = join(packageRoot, "skills", "gamma", "SKILL.md");
    const service = makeService(fixture);

    const result = await service.remove(skillPath);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("not_removable");
  });

  it("an unknown path answers not_found", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.remove(join(fixture.agentDir, "skills", "nope", "SKILL.md"));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("not_found");
  });

  it("a spawn failure answers remove_failed with the spawn's stderr", async () => {
    const fixture = await buildFixture();
    const betaDir = join(fixture.home, ".agents", "skills", "beta");
    await writeSkill(betaDir, "beta-skill");
    const betaPath = join(betaDir, "SKILL.md");
    const lockPath = join(fixture.home, ".agents", ".skill-lock.json");
    await mkdir(join(fixture.home, ".agents"), { recursive: true });
    await writeFile(
      lockPath,
      JSON.stringify({ version: 3, skills: { "beta-skill": { source: "owner/repo" } } }),
      "utf8",
    );
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: 1, stderr: "boom" }),
    });

    const result = await service.remove(betaPath);
    expect(result.ok).toBe(false);
    expect(result.error).toBe("remove_failed");
    expect(result.stderr).toBe("boom");
  });
});

describe("ResourceService.removePackage (Settings → Extensions)", () => {
  it("removes a whole package by spawning `pi remove <source>`", async () => {
    const fixture = await buildFixture();
    const packageRoot = join(fixture.home, "pkgs", "fake-pkg");
    await writeSkill(join(packageRoot, "skills", "gamma"), "gamma-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [packageRoot] }),
      "utf8",
    );

    const calls: { command: string[]; cwd?: string }[] = [];
    const service = makeService(fixture, {
      spawn: async ({ command, cwd }) => {
        calls.push({ command, cwd });
        await writeFile(
          join(fixture.agentDir, "settings.json"),
          JSON.stringify({ packages: [] }),
          "utf8",
        );
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.removePackage(packageRoot);
    expect(result.ok).toBe(true);
    expect(result.packages).toEqual([]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toEqual(expect.arrayContaining(["remove", packageRoot]));
    // Relative local-path entries are relative to agentDir; `pi remove` resolves against its cwd.
    expect(calls[0]?.cwd).toBe(fixture.agentDir);
  });

  it("never puts embedded git credentials on the wire, yet removes by the redacted source", async () => {
    const fixture = await buildFixture();
    const secret = "git:https://user:tok@127.0.0.1:1/r.git?access_token=sekret";
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [secret] }),
      "utf8",
    );

    const calls: string[][] = [];
    const service = makeService(fixture, {
      spawn: async ({ command }) => {
        calls.push(command);
        await writeFile(
          join(fixture.agentDir, "settings.json"),
          JSON.stringify({ packages: [] }),
          "utf8",
        );
        return { exitCode: 0, stderr: "" };
      },
    });

    const listed = await service.list();
    const wireSource = listed.packages[0]?.source ?? "";
    expect(JSON.stringify(listed)).not.toMatch(/sekret|user:tok/);

    const result = await service.removePackage(wireSource);
    expect(result.ok).toBe(true);
    // The spawn receives the real settings entry, not the client's redacted echo.
    expect(calls[0]).toContain(secret);
  });

  it("an unknown source answers not_found", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.removePackage("npm:does-not-exist");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("not_found");
  });
});

describe("ResourceService.updateAll (sprint-076/task-005)", () => {
  it("spawns only `skills update -g -y`, with the spec's env; Pi packages are left alone", async () => {
    const fixture = await buildFixture();
    const calls: { command: string[]; env: Record<string, string> }[] = [];
    const service = makeService(fixture, {
      spawn: async ({ command, env }) => {
        calls.push({ command, env: env as Record<string, string> });
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.updateAll();
    expect(result.ok).toBe(true);
    expect(result.results).toEqual([{ target: "agent-skills", ok: true }]);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.command.slice(-3)).toEqual(["update", "-g", "-y"]);
    expect(calls[0]?.env.PI_CODING_AGENT_DIR).toBe(fixture.agentDir);
    expect(calls[0]?.env.GIT_TERMINAL_PROMPT).toBe("0");
  });

  it("a failed spawn answers ok:false with the agent-skills result", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: 1, stderr: "skills update failed" }),
    });

    const result = await service.updateAll();
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([
      expect.objectContaining({ target: "agent-skills", ok: false, error: "update_failed" }),
    ]);
  });
});

describe("ResourceService — the shared Pi packages lock", () => {
  it("a queued mutation does not spawn while another holder (an extension sync) has the lock", async () => {
    const fixture = await buildFixture();
    const piPackagesLock = createLimiter(1);
    const spawned: string[][] = [];
    const service = makeService(fixture, {
      piPackagesLock,
      spawn: async ({ command }) => {
        spawned.push(command);
        return { exitCode: 0, stderr: "" };
      },
    });

    const gate = Promise.withResolvers<void>();
    const held = piPackagesLock(() => gate.promise);
    const pending = service.updateAll();
    await vi.waitFor(() => expect(piPackagesLock.pendingCount).toBe(1));
    expect(spawned).toHaveLength(0);

    gate.resolve();
    await held;
    const result = await pending;
    expect(result.ok).toBe(true);
    expect(spawned).toHaveLength(1);
  });

  it("a preview does not wait for the lock: it writes nothing of Pi's", async () => {
    const fixture = await buildFixture();
    const piPackagesLock = createLimiter(1);
    const service = makeService(fixture, { piPackagesLock });

    const gate = Promise.withResolvers<void>();
    const held = piPackagesLock(() => gate.promise);
    const hostDir = join(fixture.home, "host-skills");
    await writeSkill(join(hostDir, "alpha"), "alpha-skill");
    const result = await service.preview(hostDir);
    expect(result.ok).toBe(true);
    gate.resolve();
    await held;
  });
});

describe("ResourceService.preview (sprint-077/task-003)", () => {
  it("pi_npm/pi_git answer pi_package_source without spawning: Extensions installs them", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => {
        throw new Error("must not spawn for a package kind");
      },
    });

    const npmResult = await service.preview("npm:some-pkg");
    expect(npmResult).toEqual({
      ok: false,
      error: "pi_package_source",
      kind: "pi_npm",
      source: "npm:some-pkg",
      skills: [],
    });

    const gitResult = await service.preview("git:https://example.com/r.git");
    expect(gitResult.ok).toBe(false);
    expect(gitResult.error).toBe("pi_package_source");
  });

  it("an unrecognized source answers invalid_source", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.preview("not-a-valid-source");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("invalid_source");
  });

  it("local_path previews the host folder in place without copying it", async () => {
    const fixture = await buildFixture();
    const hostDir = join(fixture.home, "host-skills");
    await writeSkill(join(hostDir, "alpha"), "alpha-skill");
    const service = makeService(fixture);

    const result = await service.preview(hostDir);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe("local_path");
    expect(result.skills).toEqual([
      expect.objectContaining({ name: "alpha-skill", valid: true, exists: false }),
    ]);
    // Nothing copied anywhere under the daemon's own scratch root.
    await expect(readdir(fixture.studioHome)).rejects.toThrow();
  });

  it("local_path with a missing directory answers invalid_source", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.preview(join(fixture.home, "does-not-exist"));
    expect(result.ok).toBe(false);
    expect(result.error).toBe("invalid_source");
  });

  it("a shallow-cloned skills_repo previews three rows, the invalid one flagged, and leaves no scratch dir", async () => {
    const fixture = await buildFixture();
    const repoUrl = makeGitRepoFixture(fixture.home);
    const service = makeService(fixture);

    const result = await service.preview(repoUrl);
    expect(result.ok).toBe(true);
    expect(result.kind).toBe("skills_repo");
    expect(result.skills).toHaveLength(3);
    const valid = result.skills.filter((s) => s.valid);
    const invalid = result.skills.filter((s) => !s.valid);
    expect(valid.map((s) => s.name).toSorted()).toEqual(["alpha-skill", "beta-skill"]);
    expect(invalid).toHaveLength(1);
    expect(invalid[0]?.name).toBe("broken");
    expect(invalid[0]?.warnings?.length).toBeGreaterThan(0);

    const tmpEntries = await readdir(join(fixture.studioHome, "tmp")).catch(() => []);
    expect(tmpEntries.filter((n) => n.startsWith("preview-"))).toEqual([]);
  });

  it("a clone failure answers preview_failed and still leaves no scratch dir", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.preview("file:///definitely/not/a/real/repo.git");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("preview_failed");

    const tmpEntries = await readdir(join(fixture.studioHome, "tmp")).catch(() => []);
    expect(tmpEntries.filter((n) => n.startsWith("preview-"))).toEqual([]);
  });

  it("a clone timeout answers preview_failed and still leaves no scratch dir", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: null, stderr: "stuck", timedOut: true }),
    });

    const result = await service.preview("owner/repo");
    expect(result.ok).toBe(false);
    expect(result.error).toBe("preview_failed");

    const tmpEntries = await readdir(join(fixture.studioHome, "tmp")).catch(() => []);
    expect(tmpEntries.filter((n) => n.startsWith("preview-"))).toEqual([]);
  });
});

describe("ResourceService.install — a Pi package source is refused", () => {
  it("answers pi_package_source for npm:/git: without spawning or touching settings", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => {
        throw new Error("must not spawn");
      },
    });

    const result = await service.install("npm:fresh-pkg");
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([
      { target: "npm:fresh-pkg", ok: false, error: "pi_package_source" },
    ]);
    expect(existsSync(join(fixture.agentDir, "settings.json"))).toBe(false);
  });
});

describe("ResourceService.installPackage (Settings → Extensions)", () => {
  it("strips a pasted `pi install` and leaves the entry exactly as pi wrote it (no filters)", async () => {
    const fixture = await buildFixture();
    const calls: string[][] = [];
    const service = makeService(fixture, {
      spawn: async ({ command }) => {
        calls.push(command);
        await writeFile(
          join(fixture.agentDir, "settings.json"),
          JSON.stringify({ packages: ["npm:fresh-pkg"] }),
          "utf8",
        );
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.installPackage("$ pi install npm:fresh-pkg");
    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slice(-2)).toEqual(["install", "npm:fresh-pkg"]);
    expect((await readSettings(fixture.agentDir)).packages).toEqual(["npm:fresh-pkg"]);
  });

  it("refuses what the parser refuses, with its sentence, and spawns nothing", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => {
        throw new Error("must not spawn");
      },
    });

    const bare = await service.installPackage("pi-deltabox");
    expect(bare.ok).toBe(false);
    expect(bare.error).toBe("invalid_source");
    expect(bare.message).toBe("Did you mean npm:pi-deltabox?");

    const project = await service.installPackage("pi install -l npm:x");
    expect(project.error).toBe("invalid_source");
  });

  it("a local path must exist on the daemon host; an existing one is passed to pi as is", async () => {
    const fixture = await buildFixture();
    const calls: string[][] = [];
    const service = makeService(fixture, {
      spawn: async ({ command }) => {
        calls.push(command);
        return { exitCode: 0, stderr: "" };
      },
    });

    const missing = await service.installPackage(join(fixture.home, "nope"));
    expect(missing.ok).toBe(false);
    expect(missing.error).toBe("path_not_found");
    expect(calls).toEqual([]);

    const dir = join(fixture.home, "local-pkg");
    await mkdir(dir, { recursive: true });
    expect((await service.installPackage(dir)).ok).toBe(true);
    expect(calls[0]?.slice(-2)).toEqual(["install", dir]);
  });

  it("a spawn timeout answers timeout with pi's stderr; the queue proceeds", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: null, stderr: "stuck", timedOut: true }),
    });

    const result = await service.installPackage("npm:x");
    expect(result).toMatchObject({ ok: false, error: "timeout", stderr: "stuck" });

    const next = await service.enqueueMutation("remove", "skills_repo", "next", async () => ({
      ok: true,
    }));
    expect(next.ok).toBe(true);
  });

  it("a nonzero exit answers install_failed with pi's stderr", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture, {
      spawn: () => Promise.resolve({ exitCode: 1, stderr: "npm ERR! 404" }),
    });

    const result = await service.installPackage("npm:x");
    expect(result).toMatchObject({ ok: false, error: "install_failed", stderr: "npm ERR! 404" });
  });
});

describe("ResourceService.setPackageEnabled (Settings → Extensions)", () => {
  async function withLocalPackage(entry: (root: string) => unknown) {
    const fixture = await buildFixture();
    const root = join(fixture.home, "pkgs", "gamma-pkg");
    await writeSkill(join(root, "skills", "gamma"), "gamma-skill");
    await writeSkill(join(root, "skills", "delta"), "delta-skill");
    await writeFile(
      join(fixture.agentDir, "settings.json"),
      JSON.stringify({ packages: [entry(root)] }),
      "utf8",
    );
    return { fixture, root, service: makeService(fixture) };
  }

  it("off filters every type to [] and loads nothing; on puts the previous filters back", async () => {
    const { fixture, root, service } = await withLocalPackage((r) => ({
      source: r,
      skills: ["skills/gamma"],
    }));
    const before = await service.list();
    expect(before.packages[0]).toMatchObject({ enabled: true, resources: { skills: 1 } });

    const off = await service.setPackageEnabled(root, false);
    expect(off.ok).toBe(true);
    expect(off.packages[0]).toMatchObject({
      enabled: false,
      resources: { extensions: 0, skills: 0, prompts: 0, themes: 0 },
    });
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, extensions: [], skills: [], prompts: [], themes: [] },
    ]);

    const on = await service.setPackageEnabled(root, true);
    expect(on.ok).toBe(true);
    expect(on.packages[0]).toMatchObject({ enabled: true, resources: { skills: 1 } });
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, skills: ["skills/gamma"] },
    ]);
  });

  it("a bare entry switched off and on again is the bare string pi install wrote", async () => {
    const { fixture, root, service } = await withLocalPackage((r) => r);

    await service.setPackageEnabled(root, false);
    const on = await service.setPackageEnabled(root, true);
    expect(on.packages[0]).toMatchObject({ enabled: true, resources: { skills: 2 } });
    expect((await readSettings(fixture.agentDir)).packages).toEqual([root]);
  });

  it("the filters kept for switching on survive a daemon restart", async () => {
    const { fixture, root, service } = await withLocalPackage((r) => ({
      source: r,
      skills: ["skills/delta"],
    }));
    await service.setPackageEnabled(root, false);

    const restarted = makeService(fixture);
    await restarted.setPackageEnabled(root, true);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, skills: ["skills/delta"] },
    ]);
  });

  it("already in the asked state answers ok and writes nothing; an unknown source is not_found", async () => {
    const { fixture, root, service } = await withLocalPackage((r) => r);
    expect((await service.setPackageEnabled(root, true)).ok).toBe(true);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([root]);

    const unknown = await service.setPackageEnabled("npm:nope", false);
    expect(unknown).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("ResourceService.install — skills_repo picks (sprint-077/task-005)", () => {
  it("spawns `skills add <src> -g -a pi -y -s <picked…>`; results come from the post-spawn existence check", async () => {
    const fixture = await buildFixture();
    const calls: string[][] = [];
    const service = makeService(fixture, {
      spawn: async ({ command }) => {
        calls.push(command);
        // Simulate the CLI installing only "alpha", not "beta".
        await writeSkill(join(fixture.home, ".agents", "skills", "alpha"), "alpha");
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.install("owner/repo", ["alpha", "beta"]);
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([
      { target: "alpha", ok: true },
      { target: "beta", ok: false, error: "install_failed", stderr: "" },
    ]);

    expect(calls).toHaveLength(1);
    const argv = calls[0] as string[];
    expect(argv).toEqual(expect.arrayContaining(["owner/repo", "-g", "-a", "pi", "-y", "-s"]));
    expect(argv.slice(argv.indexOf("-s") + 1)).toEqual(["alpha", "beta"]);
    expect(argv.indexOf("owner/repo")).toBeLessThan(argv.indexOf("-s"));
  });

  it("a picked name already present without replace is excluded as name_exists, never spawned for that name", async () => {
    const fixture = await buildFixture();
    await writeSkill(join(fixture.home, ".agents", "skills", "alpha"), "alpha");
    const calls: string[][] = [];
    const service = makeService(fixture, {
      spawn: async ({ command }) => {
        calls.push(command);
        await writeSkill(join(fixture.home, ".agents", "skills", "beta"), "beta");
        return { exitCode: 0, stderr: "" };
      },
    });

    const result = await service.install("owner/repo", ["alpha", "beta"]);
    expect(result.results).toEqual([
      { target: "alpha", ok: false, error: "name_exists" },
      { target: "beta", ok: true },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain("beta");
    expect(calls[0]).not.toContain("alpha");
  });

  it("no picked skills answers invalid_source", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);

    const result = await service.install("owner/repo", []);
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([{ target: "owner/repo", ok: false, error: "invalid_source" }]);
  });
});

describe("ResourceService.install — local_path (sprint-077/task-005)", () => {
  it("appends a bare <absPath> to settings.skills once; nothing is copied; shows as a settings_path row", async () => {
    const fixture = await buildFixture();
    const hostDir = join(fixture.home, "host-skills");
    await writeSkill(hostDir, "alpha-skill");
    const service = makeService(fixture);

    const result = await service.install(hostDir);
    expect(result.ok).toBe(true);
    expect(result.results).toEqual([{ target: hostDir, ok: true }]);

    const settings = await readSettings(fixture.agentDir);
    expect(settings.skills).toEqual([hostDir]);

    const row = result.skills.find((s) => s.name === "alpha-skill");
    expect(row?.origin).toBe("settings_path");

    // Installing the same path again doesn't duplicate the entry.
    const again = await service.install(hostDir);
    expect(again.ok).toBe(true);
    const settingsAgain = await readSettings(fixture.agentDir);
    expect(settingsAgain.skills).toEqual([hostDir]);
  });

  it("a missing directory answers invalid_source", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);
    const missing = join(fixture.home, "does-not-exist");

    const result = await service.install(missing);
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([{ target: missing, ok: false, error: "invalid_source" }]);
  });
});

describe("ResourceService.close", () => {
  const SHUTTING_DOWN = "the daemon is shutting down";
  const leftovers: number[] = [];

  afterEach(() => {
    for (const pid of leftovers.splice(0)) killQuietly(pid);
  });

  it("rejects a preview queued behind a running one; the running one has cleaned up when close resolves", async () => {
    const fixture = await buildFixture();
    const started = Promise.withResolvers<void>();
    const childDies = Promise.withResolvers<void>();
    const service = makeService(fixture, {
      spawn: async () => {
        started.resolve();
        await childDies.promise;
        return { exitCode: null, stderr: "" }; // the clone's child was killed by the stop
      },
    });

    const running = service.preview("owner/repo"); // a `skills_repo` clone into a scratch dir
    await started.promise;
    const queued = service.preview("owner/other");
    const closing = service.close();
    childDies.resolve();

    const [first] = await Promise.all([
      running,
      expect(queued).rejects.toThrow(SHUTTING_DOWN),
      closing,
    ]);
    expect(first).toMatchObject({ ok: false, error: "preview_failed" });
    const tmpEntries = await readdir(join(fixture.studioHome, "tmp")).catch(() => []);
    expect(tmpEntries.filter((n) => n.startsWith("preview-"))).toEqual([]);
  });

  it("rejects a preview and an install requested after close, spawning nothing", async () => {
    const fixture = await buildFixture();
    const spawn = vi.fn(() => Promise.resolve({ exitCode: 0, stderr: "" }));
    const service = makeService(fixture, { spawn });

    await service.close();

    await expect(service.preview("owner/repo")).rejects.toThrow(SHUTTING_DOWN);
    await expect(service.install("npm:some-pkg")).rejects.toThrow(SHUTTING_DOWN);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("kills a child started through its own seam (a real sleep 60)", async () => {
    const fixture = await buildFixture();
    const service = makeService(fixture);
    const running = service.runSpawn(
      ["sh", "-c", 'echo $$ > "$1"; exec sleep 60', "sh", join(fixture.home, "pid")],
      { PATH: process.env.PATH ?? "" },
      60_000,
    );
    const pid = await readPid(join(fixture.home, "pid"));
    leftovers.push(pid);

    await service.close();

    expect(isAlive(pid)).toBe(false);
    await expect(running).resolves.toMatchObject({ ok: false, exitCode: null });
  });
});

describe("ResourceService.setCategories / setEnabled category_off", () => {
  const QC_SKILL = "packs/qc/sub/qc-one/SKILL.md";
  const MD_SKILL = "packs/md/sub/md-one/SKILL.md";

  async function categoryFixture(
    entry: (root: string) => unknown = (root) => root,
    catalog: unknown = {
      catalog: 2,
      categories: [
        { id: "qc", label: "QC", folders: ["packs/qc"] },
        { id: "md", label: "MD", folders: ["packs/md"] },
        { id: "core", label: "Core", folders: ["packs/core"], always: true },
        { id: "later", label: "Later", folders: ["packs/later"] },
      ],
    },
  ): Promise<{ fixture: Fixture; root: string; settingsPath: string }> {
    const fixture = await buildFixture();
    const root = join(fixture.home, "pkgs", "cat-pkg");
    await writeSkill(join(root, "packs", "qc", "sub", "qc-one"), "qc-one");
    await writeSkill(join(root, "packs", "md", "sub", "md-one"), "md-one");
    await mkdir(join(root, "ext"), { recursive: true });
    await writeFile(join(root, "ext", "index.ts"), "export default function () {}\n", "utf8");
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({
        name: "cat-pkg",
        piStudio: { skillCategories: "catalog.json" },
        pi: { skills: ["./packs"], extensions: ["./ext/index.ts"] },
      }),
      "utf8",
    );
    await writeFile(join(root, "catalog.json"), JSON.stringify(catalog), "utf8");
    const settingsPath = join(fixture.agentDir, "settings.json");
    await writeFile(settingsPath, JSON.stringify({ packages: [entry(root)] }), "utf8");
    return { fixture, root, settingsPath };
  }

  it("off writes only the skills rules, on collapses back to the bare source, and a repeat writes nothing", async () => {
    const { fixture, root, settingsPath } = await categoryFixture();
    const { calls, broadcast } = makeBroadcastRecorder();
    const service = makeService(fixture, { broadcast });

    const off = await service.setCategories(root, { qc: false });
    expect(off.ok).toBe(true);
    expect(await readSettings(fixture.agentDir)).toEqual({
      packages: [{ source: root, skills: ["!packs/qc/**"] }],
    });
    const pkg = off.packages[0]!;
    expect(pkg.skillCategories?.categories.find((c) => c.id === "qc")).toMatchObject({
      enabled: false,
      skillCount: 1,
    });
    expect(off.skills.find((s) => s.path.endsWith(QC_SKILL))?.enabled).toBe(false);
    expect(off.skills.find((s) => s.path.endsWith(MD_SKILL))?.enabled).toBe(true);
    const written = await readFile(settingsPath, "utf8");
    const raw = JSON.parse(written) as { packages: Record<string, unknown>[] };
    for (const key of ["extensions", "prompts", "themes"])
      expect(raw.packages[0]).not.toHaveProperty(key);

    const mtime = statSync(settingsPath).mtimeMs;
    await sleep(20);
    const again = await service.setCategories(root, { qc: false });
    expect(again.ok).toBe(true);
    expect(await readFile(settingsPath, "utf8")).toBe(written);
    expect(statSync(settingsPath).mtimeMs).toBe(mtime);
    expect(calls).toHaveLength(1);

    const on = await service.setCategories(root, { qc: true });
    expect(on.ok).toBe(true);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([root]);
    expect(calls).toHaveLength(2);
  });

  it("turning off drops a per-skill + under the folder and keeps a - through off and on", async () => {
    const { fixture, root } = await categoryFixture((r) => ({
      source: r,
      skills: [`+${QC_SKILL}`, `-${MD_SKILL}`, "keep/**"],
    }));
    const service = makeService(fixture);

    await service.setCategories(root, { qc: false, md: false });
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, skills: [`-${MD_SKILL}`, "keep/**", "!packs/qc/**", "!packs/md/**"] },
    ]);
    await service.setCategories(root, { qc: true, md: true });
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, skills: [`-${MD_SKILL}`, "keep/**"] },
    ]);
  });

  it("refuses with a domain error and writes nothing", async () => {
    const { fixture, root, settingsPath } = await categoryFixture();
    const service = makeService(fixture);
    const before = await readFile(settingsPath, "utf8");

    expect((await service.setCategories(join(root, "other"), { qc: false })).error).toBe(
      "not_found",
    );
    expect(await service.setCategories(root, { nope: false })).toMatchObject({
      ok: false,
      error: "invalid_category",
      message: "unknown category nope",
    });
    expect((await service.setCategories(root, { core: false })).error).toBe("invalid_category");
    expect(await readFile(settingsPath, "utf8")).toBe(before);

    const off = await service.setPackageEnabled(root, false);
    expect(off.ok).toBe(true);
    const offText = await readFile(settingsPath, "utf8");
    expect((await service.setCategories(root, { qc: false })).error).toBe("package_off");
    expect(await readFile(settingsPath, "utf8")).toBe(offText);
  });

  it("answers no_categories for a package without a valid catalog", async () => {
    const { fixture, root } = await categoryFixture(undefined, { catalog: 1 });
    const service = makeService(fixture);
    expect((await service.setCategories(root, { qc: false })).error).toBe("no_categories");
    expect((await readSettings(fixture.agentDir)).packages).toEqual([root]);
  });

  it("overlapping writes all land and none answers a false settings_unreadable (K18)", async () => {
    const { fixture, root } = await categoryFixture();
    const service = makeService(fixture);
    const skillPath = join(root, "packs", "md", "sub", "md-one", "SKILL.md");
    for (let i = 0; i < 20; i++) {
      const answers = await Promise.all([
        service.setCategories(root, { qc: false }),
        service.setCategories(root, { later: false }),
        service.setEnabled(skillPath, false),
        service.reconcileCategories().then(() => ({ ok: true })),
      ]);
      expect(answers.map((a) => a.ok)).toEqual([true, true, true, true]);
      expect((await readSettings(fixture.agentDir)).packages).toEqual([
        { source: root, skills: ["!packs/qc/**", "!packs/later/**", `-${MD_SKILL}`] },
      ]);
      const back = await Promise.all([
        service.setCategories(root, { qc: true }),
        service.setCategories(root, { later: true }),
        service.setEnabled(skillPath, true),
      ]);
      expect(back.map((a) => a.ok)).toEqual([true, true, true]);
      // Pi's toggle turns `-p` into `+p`; the next round's off turns it back.
      expect((await readSettings(fixture.agentDir)).packages).toEqual([
        { source: root, skills: [`+${MD_SKILL}`] },
      ]);
    }
  });

  it("a toggle and a category switch wait for a Pi package command holding the lock", async () => {
    const { fixture, root } = await categoryFixture();
    const lock = createLimiter(1);
    const service = makeService(fixture, { piPackagesLock: lock });
    const gate = Promise.withResolvers<void>();
    const held = lock(() => gate.promise);
    let settled = 0;
    const pending = [
      service.setCategories(root, { qc: false }).then(() => settled++),
      service.setEnabled(join(root, MD_SKILL), false).then(() => settled++),
    ];
    await sleep(100);
    expect(settled).toBe(0);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([root]);
    gate.resolve();
    await held;
    await Promise.all(pending);
    expect(settled).toBe(2);
  });

  it("warns once per package and reason for an invalid manifest", async () => {
    const { fixture } = await categoryFixture(undefined, { catalog: 2, categories: [] });
    const warnings: unknown[] = [];
    const logger = { ...silentLogger(), warn: (...args: unknown[]) => warnings.push(args) };
    const service = new ResourceService({
      config: fixture.config,
      fileWatchService: makeWatchService(),
      broadcast: (() => {}) as never,
      getActiveSessions: () => [],
      logger: logger as never,
      externalDebounceMs: TEST_DEBOUNCE_MS,
      studioHome: fixture.studioHome,
    });
    await service.list();
    await service.list();
    await service.reconcileCategories();
    expect(
      warnings.filter((w) => JSON.stringify(w).includes("ignoring invalid manifest")),
    ).toHaveLength(1);
  });

  it("answers settings_unreadable for a corrupt settings.json", async () => {
    const { fixture, root, settingsPath } = await categoryFixture();
    await writeFile(settingsPath, "{not json", "utf8");
    const service = makeService(fixture);
    expect((await service.setCategories(root, { qc: false })).error).toBe("settings_unreadable");
    expect(await readFile(settingsPath, "utf8")).toBe("{not json");
  });

  it("refuses a per-skill toggle in an off category (category_off) and allows it in an on one", async () => {
    const { fixture, root } = await categoryFixture();
    const service = makeService(fixture);
    await service.setCategories(root, { qc: false });
    const settingsBefore = await readSettings(fixture.agentDir);

    const refused = await service.setEnabled(join(root, QC_SKILL), true);
    expect(refused).toMatchObject({ ok: false, error: "category_off" });
    expect(await readSettings(fixture.agentDir)).toEqual(settingsBefore);

    const allowed = await service.setEnabled(join(root, MD_SKILL), false);
    expect(allowed.ok).toBe(true);
    expect((await readSettings(fixture.agentDir)).packages).toEqual([
      { source: root, skills: ["!packs/qc/**", `-${MD_SKILL}`] },
    ]);
  });

  describe("reconcileCategories", () => {
    const CATALOG_PLUS_FOLDER = {
      catalog: 2,
      categories: [
        { id: "qc", label: "QC", folders: ["packs/qc", "packs/qc2"] },
        { id: "md", label: "MD", folders: ["packs/md", "packs/md2"] },
      ],
    };

    it("completes an off category with a folder an update added, leaves an on one alone, and broadcasts once", async () => {
      const { fixture, root, settingsPath } = await categoryFixture((r) => ({
        source: r,
        skills: ["!packs/qc/**", `+${QC_SKILL}`, "keep/**"],
      }));
      await writeFile(join(root, "catalog.json"), JSON.stringify(CATALOG_PLUS_FOLDER), "utf8");
      const { calls, broadcast } = makeBroadcastRecorder();
      const service = makeService(fixture, { broadcast });

      await service.reconcileCategories();

      expect((await readSettings(fixture.agentDir)).packages).toEqual([
        { source: root, skills: ["!packs/qc/**", "keep/**", "!packs/qc2/**"] },
      ]);
      expect(calls).toEqual([{ type: "skills_changed", reason: "external" }]);

      const written = await readFile(settingsPath, "utf8");
      const mtime = statSync(settingsPath).mtimeMs;
      await sleep(20);
      await service.reconcileCategories();
      expect(await readFile(settingsPath, "utf8")).toBe(written);
      expect(statSync(settingsPath).mtimeMs).toBe(mtime);
      expect(calls).toHaveLength(1);
    });

    it("writes nothing for a bare entry, an on category, a package that is off or one without a catalog", async () => {
      const { fixture, root, settingsPath } = await categoryFixture();
      await writeFile(join(root, "catalog.json"), JSON.stringify(CATALOG_PLUS_FOLDER), "utf8");
      const { calls, broadcast } = makeBroadcastRecorder();
      const service = makeService(fixture, { broadcast });
      const before = await readFile(settingsPath, "utf8");

      await service.reconcileCategories();
      expect(await readFile(settingsPath, "utf8")).toBe(before);

      await writeFile(
        settingsPath,
        JSON.stringify({ packages: [{ source: root, skills: [`-${MD_SKILL}`] }] }),
        "utf8",
      );
      const onOnly = await readFile(settingsPath, "utf8");
      await service.reconcileCategories();
      expect(await readFile(settingsPath, "utf8")).toBe(onOnly);

      await writeFile(join(root, "catalog.json"), JSON.stringify({ catalog: 1 }), "utf8");
      await writeFile(
        settingsPath,
        JSON.stringify({ packages: [{ source: root, skills: ["!packs/qc/**"] }] }),
        "utf8",
      );
      const noCatalog = await readFile(settingsPath, "utf8");
      await service.reconcileCategories();
      expect(await readFile(settingsPath, "utf8")).toBe(noCatalog);
      expect(calls).toHaveLength(0);
    });

    it("waits for the Pi packages lock", async () => {
      const { fixture, root, settingsPath } = await categoryFixture((r) => ({
        source: r,
        skills: ["!packs/qc/**"],
      }));
      await writeFile(join(root, "catalog.json"), JSON.stringify(CATALOG_PLUS_FOLDER), "utf8");
      const piPackagesLock = createLimiter(1);
      const service = makeService(fixture, { piPackagesLock });
      const before = await readFile(settingsPath, "utf8");

      const gate = Promise.withResolvers<void>();
      const held = piPackagesLock(() => gate.promise);
      const pending = service.reconcileCategories();
      await vi.waitFor(() => expect(piPackagesLock.pendingCount).toBe(1));
      expect(await readFile(settingsPath, "utf8")).toBe(before);

      gate.resolve();
      await held;
      await pending;
      expect((await readSettings(fixture.agentDir)).packages).toEqual([
        { source: root, skills: ["!packs/qc/**", "!packs/qc2/**"] },
      ]);
    });

    it("never throws: an unreadable settings.json is left as it is", async () => {
      const { fixture, settingsPath } = await categoryFixture();
      await writeFile(settingsPath, "{not json", "utf8");
      const { calls, broadcast } = makeBroadcastRecorder();
      const service = makeService(fixture, { broadcast });
      await expect(service.reconcileCategories()).resolves.toBeUndefined();
      expect(await readFile(settingsPath, "utf8")).toBe("{not json");
      expect(calls).toHaveLength(0);
    });
  });
});
