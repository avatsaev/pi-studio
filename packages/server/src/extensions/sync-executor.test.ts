import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { persistedConfigSchema, type PersistedConfig } from "../config/daemon-config.js";
import { silentLogger } from "../logging/logger.js";
import { recordingLogger } from "../test-support/recording-logger.js";
import {
  effectivePiHomeKey,
  extensionsStatePath,
  loadExtensionsState,
  saveExtensionsState,
  type PiHomeState,
} from "./extensions-state.js";
import type { RemovalPlan, SyncPlan } from "./sync-planner.js";

// `resolveBundledPiCli` always resolves successfully in this dev environment (the real dependency
// is installed) — every test below relies on that for realistic behavior, EXCEPT the "skipped"
// case, which needs it to return null. Mock only that one export, toggled by `forceNoBundledCli`,
// keeping everything else in the module real. Same idiom as file-watch-service.test.ts's
// `fakeHomeDir`-backed `node:os` mock.
let forceNoBundledCli = false;
vi.mock("../agent/providers/pi/rpc-transport.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../agent/providers/pi/rpc-transport.js")>();
  return {
    ...actual,
    resolveBundledPiCli: () => (forceNoBundledCli ? null : actual.resolveBundledPiCli()),
  };
});

const { classify, executePlan, updateInstalledExtensions } = await import("./sync-executor.js");
type InstallSpawn = import("./sync-executor.js").InstallSpawn;

function tempHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "pi-studio-sync-executor-"));
}

const CONFIG = persistedConfigSchema.parse({});
const PI_HOME_KEY = effectivePiHomeKey(CONFIG);

function planOf(actions: { identity: string; pack: string; source: string }[]): SyncPlan {
  return { actions, entries: [] };
}

function action(identity: string): { identity: string; pack: string; source: string } {
  return { identity, pack: "core", source: `npm:${identity}` };
}

const failOnB: InstallSpawn = async ({ command }) => {
  const identity = command.at(-1) as string;
  if (identity === "npm:b") throw new Error("aborted mid-action");
  return { exitCode: 0, stderr: "" };
};

describe("executePlan — isolation (primary)", () => {
  it("one failure among four does not abort the run; 3 successes committed, 1 failure reported", async () => {
    const home = await tempHome();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      const identity = command.at(-1) as string;
      calls.push(identity);
      if (identity === "npm:b") return { exitCode: 1, stderr: "npm error 404 Not Found" };
      return { exitCode: 0, stderr: "" };
    };

    const plan = planOf(["a", "b", "c", "d"].map(action));
    const report = await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    expect(calls).toEqual(["npm:a", "npm:b", "npm:c", "npm:d"]);
    expect(report.outcome).toBe("partial");
    expect(report.installed.toSorted()).toEqual(["a", "c", "d"]);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toMatchObject({
      identity: "b",
      source: "npm:b",
      pack: "core",
      reason: "not_found",
    });

    const state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    const piHomeState = state.piHomes[PI_HOME_KEY];
    expect(Object.keys(piHomeState?.offered ?? {}).toSorted()).toEqual(["a", "c", "d"]);
  });

  it("a throwing seam cannot abort the run — every later action still attempted", async () => {
    const home = await tempHome();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      const identity = command.at(-1) as string;
      calls.push(identity);
      if (identity === "npm:b") throw new Error("boom: spawn exploded");
      return { exitCode: 0, stderr: "" };
    };

    const plan = planOf(["a", "b", "c"].map(action));
    const report = await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    expect(calls).toEqual(["npm:a", "npm:b", "npm:c"]);
    expect(report.installed.toSorted()).toEqual(["a", "c"]);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]?.identity).toBe("b");
    expect(report.failures[0]?.message).toContain("boom: spawn exploded");
  });

  it("multiple failures with different causes are all reported, never truncated or collapsed", async () => {
    const home = await tempHome();
    const outcomes: Record<string, { exitCode: number; stderr: string } | "throw"> = {
      a: { exitCode: 0, stderr: "" },
      b: { exitCode: 1, stderr: "npm error 404 Not Found" },
      c: { exitCode: 1, stderr: "npm error code E401 Unauthorized" },
      d: { exitCode: 0, stderr: "" },
      e: "throw",
    };
    const spawn: InstallSpawn = async ({ command }) => {
      const identity = (command.at(-1) as string).slice("npm:".length);
      const outcome = outcomes[identity];
      if (outcome === "throw") throw new Error("timeout-ish failure");
      return outcome as { exitCode: number; stderr: string };
    };

    const plan = planOf(["a", "b", "c", "d", "e"].map(action));
    const report = await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    expect(report.outcome).toBe("partial");
    expect(report.installed.toSorted()).toEqual(["a", "d"]);
    expect(report.failures).toHaveLength(3);
    expect(report.failures.map((f) => f.identity).toSorted()).toEqual(["b", "c", "e"]);
    expect(report.failures.find((f) => f.identity === "b")?.reason).toBe("not_found");
    expect(report.failures.find((f) => f.identity === "c")?.reason).toBe("unauthorized");
  });
});

describe("executePlan — retry semantics", () => {
  it("re-running against the resulting state retries only the failed identities", async () => {
    const home = await tempHome();
    let call = 0;
    const spawn: InstallSpawn = async ({ command }) => {
      call++;
      const identity = command.at(-1) as string;
      return identity === "npm:b" ? { exitCode: 1, stderr: "fail" } : { exitCode: 0, stderr: "" };
    };

    const firstPlan = planOf(["a", "b", "c"].map(action));
    await executePlan(firstPlan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });
    expect(call).toBe(3);

    // A second sync's planner would only plan "b" again (a/c are now offered) — simulate that here.
    call = 0;
    const secondPlan = planOf([action("b")]);
    const report = await executePlan(secondPlan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });
    expect(call).toBe(1);
    expect(report.failures[0]?.identity).toBe("b");
  });

  it("attempts increments across failing runs; a later success clears the failures record", async () => {
    const home = await tempHome();
    let shouldFail = true;
    const spawn: InstallSpawn = async () =>
      shouldFail ? { exitCode: 1, stderr: "fail" } : { exitCode: 0, stderr: "" };

    const plan = planOf([action("a")]);
    await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });
    await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    let state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    expect(state.piHomes[PI_HOME_KEY]?.failures.a?.attempts).toBe(2);

    shouldFail = false;
    await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    expect(state.piHomes[PI_HOME_KEY]?.failures.a).toBeUndefined();
    expect(state.piHomes[PI_HOME_KEY]?.offered.a).toBeDefined();
  });
});

describe("executePlan — per-action persistence", () => {
  it("state is persisted after every action, even one that never completes", async () => {
    const home = await tempHome();
    const spawn = failOnB;

    // Only actions a/b run to simulate "abort after action 2 of 4" — actions 3/4 are never even
    // submitted, mirroring what a process kill right after action 2 would leave on disk.
    const plan = planOf(["a", "b"].map(action));
    await executePlan(plan, {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });

    const state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    const piHomeState = state.piHomes[PI_HOME_KEY];
    expect(piHomeState?.offered.a).toBeDefined();
    expect(piHomeState?.failures.b).toBeDefined();
  });
});

describe("executePlan — empty plan / no bundled pi", () => {
  it("empty plan ⇒ outcome noop, seam never called, no state write", async () => {
    const home = await tempHome();
    const spawn = vi.fn<InstallSpawn>();
    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });
    expect(report).toMatchObject({ outcome: "noop", installed: [], failures: [] });
    expect(spawn).not.toHaveBeenCalled();
    expect(await loadExtensionsState(home)).toEqual({ version: 1, piHomes: {} });
  });

  it("no bundled pi CLI ⇒ outcome skipped, zero failures rows, seam never called", async () => {
    forceNoBundledCli = true;
    try {
      const home = await tempHome();
      const spawn = vi.fn<InstallSpawn>();
      const report = await executePlan(planOf([action("a")]), {
        home,
        piHomeKey: PI_HOME_KEY,
        config: CONFIG,
        spawn,
        logger: silentLogger(),
      });
      expect(report.outcome).toBe("skipped");
      expect(report.failures).toEqual([]);
      expect(spawn).not.toHaveBeenCalled();
    } finally {
      forceNoBundledCli = false;
    }
  });
});

describe("executePlan — env assertions", () => {
  it("the seam receives the non-interactive guards and PI_CODING_AGENT_DIR = effectivePiHomeKey(config)", async () => {
    const home = await tempHome();
    let seenEnv: Record<string, string> | undefined;
    const spawn: InstallSpawn = async ({ env }) => {
      seenEnv = env;
      return { exitCode: 0, stderr: "" };
    };
    const config = persistedConfigSchema.parse({ daemon: { piHome: "/custom/.pi" } });
    await executePlan(planOf([action("a")]), {
      home,
      piHomeKey: effectivePiHomeKey(config),
      config,
      spawn,
      logger: silentLogger(),
    });
    expect(seenEnv?.GIT_TERMINAL_PROMPT).toBe("0");
    expect(seenEnv?.GIT_SSH_COMMAND).toContain("BatchMode=yes");
    expect(seenEnv?.npm_config_yes).toBe("true");
    expect(seenEnv?.PI_CODING_AGENT_DIR).toBe(effectivePiHomeKey(config));
  });

  it("the override case: PI_CODING_AGENT_DIR still matches effectivePiHomeKey(config), not a stale piHomeKey", async () => {
    const home = await tempHome();
    let seenEnv: Record<string, string> | undefined;
    const spawn: InstallSpawn = async ({ env }) => {
      seenEnv = env;
      return { exitCode: 0, stderr: "" };
    };
    const config = persistedConfigSchema.parse({
      daemon: { piHome: "/custom/.pi" },
      agents: { providers: { pi: { env: { PI_CODING_AGENT_DIR: "/explicit/agent" } } } },
    });
    await executePlan(planOf([action("a")]), {
      home,
      piHomeKey: effectivePiHomeKey(config),
      config,
      spawn,
      logger: silentLogger(),
    });
    expect(seenEnv?.PI_CODING_AGENT_DIR).toBe("/explicit/agent");
  });
});

describe("executePlan — timeout", () => {
  it("a seam result of timedOut: true is reported reason 'timeout' and the run continues", async () => {
    const home = await tempHome();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      const identity = command.at(-1) as string;
      calls.push(identity);
      if (identity === "npm:a") return { exitCode: null, stderr: "", timedOut: true };
      return { exitCode: 0, stderr: "" };
    };
    const report = await executePlan(planOf(["a", "b"].map(action)), {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger: silentLogger(),
    });
    expect(calls).toEqual(["npm:a", "npm:b"]);
    expect(report.failures.find((f) => f.identity === "a")?.reason).toBe("timeout");
    expect(report.installed).toEqual(["b"]);
  });
});

describe("executePlan — stop", () => {
  it("an abort during a package ends the run: the killed package is no failure, the next is not started, executePlan rejects", async () => {
    const home = await tempHome();
    const stop = new AbortController();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      const identity = command.at(-1) as string;
      calls.push(identity);
      if (identity === "npm:b") {
        // The daemon stops while `b` installs: its child dies and the seam reports a signal exit.
        stop.abort(new Error("the daemon is shutting down"));
        return { exitCode: null, stderr: "" };
      }
      return { exitCode: 0, stderr: "" };
    };

    await expect(
      executePlan(planOf(["a", "b", "c"].map(action)), {
        home,
        piHomeKey: PI_HOME_KEY,
        config: CONFIG,
        spawn,
        signal: stop.signal,
        logger: silentLogger(),
      }),
    ).rejects.toThrow("the daemon is shutting down");

    expect(calls).toEqual(["npm:a", "npm:b"]);
    const state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    const piHomeState = state.piHomes[PI_HOME_KEY];
    expect(Object.keys(piHomeState?.offered ?? {})).toEqual(["a"]);
    expect(piHomeState?.failures).toEqual({});
  });

  it("a seam that rejects because the daemon stopped records no failure either", async () => {
    const home = await tempHome();
    const stop = new AbortController();
    const spawn: InstallSpawn = async () => {
      stop.abort(new Error("the daemon is shutting down"));
      throw new Error("the daemon is shutting down");
    };
    await expect(
      executePlan(planOf([action("a")]), {
        home,
        piHomeKey: PI_HOME_KEY,
        config: CONFIG,
        spawn,
        signal: stop.signal,
        logger: silentLogger(),
      }),
    ).rejects.toThrow("the daemon is shutting down");
    const state = await loadExtensionsState(home);
    if (state === "unreadable") throw new Error("state unreadable");
    expect(state.piHomes[PI_HOME_KEY]?.failures).toEqual({});
  });

  it("an already aborted signal starts no package", async () => {
    const home = await tempHome();
    const stop = new AbortController();
    stop.abort(new Error("the daemon is shutting down"));
    const spawn = vi.fn<InstallSpawn>();
    await expect(
      executePlan(planOf([action("a")]), {
        home,
        piHomeKey: PI_HOME_KEY,
        config: CONFIG,
        spawn,
        signal: stop.signal,
        logger: silentLogger(),
      }),
    ).rejects.toThrow("the daemon is shutting down");
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("executePlan — credentials never leave the failure path", () => {
  const URL_SECRET = "hunter2-secret";
  const QUERY_SECRET = "abc123token";
  const STDERR =
    `fatal: unable to access 'https://user:${URL_SECRET}@git.example/repo.git/'\n` +
    `retry https://registry.example/pkg?token=${QUERY_SECRET}&x=1\n`;
  const credentialed = {
    identity: "repo",
    pack: "core",
    source: `git:https://user:${URL_SECRET}@git.example/repo.git?token=${QUERY_SECRET}`,
  };

  async function failWith(spawn: InstallSpawn): Promise<{
    stateFile: string;
    logText: string;
    reportText: string;
  }> {
    const home = await tempHome();
    const { logger, lines } = recordingLogger();
    const report = await executePlan(planOf([credentialed]), {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn,
      logger,
    });
    return {
      stateFile: await readFile(extensionsStatePath(home), "utf8"),
      logText: JSON.stringify(lines),
      reportText: JSON.stringify(report),
    };
  }

  function expectNoSecrets(text: string): void {
    expect(text).not.toContain(URL_SECRET);
    expect(text).not.toContain(QUERY_SECRET);
  }

  it("a non-zero exit keeps neither secret in the state file, the log lines or the report", async () => {
    const { stateFile, logText, reportText } = await failWith(async () => ({
      exitCode: 1,
      stderr: STDERR,
    }));
    for (const text of [stateFile, logText, reportText]) expectNoSecrets(text);
    expect(stateFile).toContain("git.example/repo.git/");
    expect(logText).toContain("failed to install recommended extension");
  });

  it("a thrown error's text is redacted the same way", async () => {
    const { stateFile, logText, reportText } = await failWith(async () => {
      throw new Error(STDERR);
    });
    for (const text of [stateFile, logText, reportText]) expectNoSecrets(text);
    expect(stateFile).toContain("retry https://registry.example/pkg");
  });

  it("the update step's error is redacted too", async () => {
    const error = await updateInstalledExtensions({
      config: CONFIG,
      spawn: async () => ({ exitCode: 1, stderr: STDERR }),
    }).catch((e: unknown) => e);
    if (!(error instanceof Error)) throw new Error("expected a rejection");
    expectNoSecrets(error.message);
  });
});

describe("classify", () => {
  it("maps each taxonomy value from a spawn result or a thrown error", () => {
    expect(classify({ exitCode: 1, stderr: "npm error code E404\n404 Not Found" })).toBe(
      "not_found",
    );
    expect(classify({ exitCode: 1, stderr: "npm error code E401 Unauthorized" })).toBe(
      "unauthorized",
    );
    expect(classify({ exitCode: 1, stderr: "npm error code E403 Forbidden" })).toBe("unauthorized");
    expect(classify({ exitCode: 1, stderr: "getaddrinfo ENOTFOUND registry.npmjs.org" })).toBe(
      "network",
    );
    expect(classify({ exitCode: 1, stderr: "connect ECONNREFUSED 127.0.0.1:443" })).toBe("network");
    expect(classify({ exitCode: null, stderr: "", timedOut: true })).toBe("timeout");
    expect(classify({ exitCode: 1, stderr: "some other npm build failure" })).toBe(
      "install_failed",
    );
    expect(classify(new Error("spawn pi ENOENT"))).toBe("spawn_failed");
    expect(classify(new Error("totally unrecognizable"))).toBe("unknown");
    expect(classify("a bare string throw")).toBe("unknown");
  });
});

describe("updateInstalledExtensions", () => {
  it("spawns the bundled pi with `update --extensions` and the sync environment", async () => {
    const calls: Parameters<InstallSpawn>[0][] = [];
    const spawn: InstallSpawn = async (args) => {
      calls.push(args);
      return { exitCode: 0, stderr: "" };
    };
    await updateInstalledExtensions({ config: CONFIG, spawn });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command.slice(-2)).toEqual(["update", "--extensions"]);
    expect(calls[0]?.command[0]).toBe(process.execPath);
    expect(calls[0]?.timeoutMs).toBe(180_000);
    expect(calls[0]?.env).toMatchObject({
      PI_CODING_AGENT_DIR: PI_HOME_KEY,
      GIT_TERMINAL_PROMPT: "0",
      npm_config_yes: "true",
    });
  });

  it("throws the reason on a non-zero exit, a timeout, and an absent bundled pi", async () => {
    await expect(
      updateInstalledExtensions({
        config: CONFIG,
        spawn: async () => ({ exitCode: 3, stderr: "boom" }),
      }),
    ).rejects.toThrow(/exited 3: boom/);
    await expect(
      updateInstalledExtensions({
        config: CONFIG,
        spawn: async () => ({ exitCode: null, stderr: "", timedOut: true }),
      }),
    ).rejects.toThrow(/timed out/);
    forceNoBundledCli = true;
    try {
      await expect(
        updateInstalledExtensions({ config: CONFIG, spawn: vi.fn<InstallSpawn>() }),
      ).rejects.toThrow(/no bundled pi/);
    } finally {
      forceNoBundledCli = false;
    }
  });
});

const removalOf = (identity: string): RemovalPlan["removals"][number] => ({
  identity,
  pack: "science",
  source: `npm:${identity}`,
  spec: `npm:${identity}`,
});

const offeredOf = (identity: string): { installedSpec: string; atVersion: string; at: string } => ({
  installedSpec: `npm:${identity}`,
  atVersion: "0.0.1",
  at: "t",
});

const NO_REMOVALS: RemovalPlan = { removals: [], kept: [], forget: [] };

/** A state file offering `offered` (the first one also carrying a failure record) and a pi-home
 *  whose settings.json holds `settingsPackages`. */
async function seed(
  offered: string[],
  settingsPackages: unknown[],
): Promise<{ home: string; config: PersistedConfig; key: string }> {
  const home = await tempHome();
  const config = persistedConfigSchema.parse({ daemon: { piHome: join(home, "pihome") } });
  const key = effectivePiHomeKey(config);
  await mkdir(key, { recursive: true });
  await writeFile(join(key, "settings.json"), JSON.stringify({ packages: settingsPackages }));
  await saveExtensionsState(home, {
    version: 1,
    piHomes: {
      [key]: {
        offered: Object.fromEntries(offered.map((id) => [id, offeredOf(id)])),
        failures: {
          [offered[0] ?? "none"]: {
            source: "npm:p",
            reason: "x",
            message: "m",
            attempts: 1,
            at: "t",
          },
        },
      },
    },
  });
  return { home, config, key };
}

async function stateOf(home: string, key: string): Promise<PiHomeState | undefined> {
  const state = await loadExtensionsState(home);
  if (state === "unreadable") throw new Error("state unreadable");
  return state.piHomes[key];
}

const failRemove: InstallSpawn = async ({ command }) =>
  command.includes("remove")
    ? { exitCode: 1, stderr: "EACCES: permission denied" }
    : { exitCode: 0, stderr: "" };

const timeoutThenThrow: InstallSpawn = async ({ command }) => {
  if (command.at(-1) === "npm:q") throw new Error("spawn exploded");
  return { exitCode: null, stderr: "", timedOut: true };
};

const alreadyAbsent: InstallSpawn = async () => ({
  exitCode: 1,
  stderr: "No matching package found for npm:p",
});

describe("executePlan — removals of a dropped pack", () => {
  it("spawns `pi remove <installedSpec>` with the install env and limit, before any install, and forgets the records", async () => {
    const { home, config, key } = await seed(["p"], ["npm:p"]);
    const calls: { command: string[]; env: Record<string, string>; timeoutMs: number }[] = [];
    const spawn: InstallSpawn = async (args) => {
      calls.push(args);
      return { exitCode: 0, stderr: "" };
    };

    const report = await executePlan(planOf([action("n")]), {
      home,
      piHomeKey: key,
      config,
      spawn,
      logger: silentLogger(),
      removals: { removals: [removalOf("p")], kept: [], forget: [] },
    });

    expect(calls.map((c) => c.command.slice(-2))).toEqual([
      ["remove", "npm:p"],
      ["install", "npm:n"],
    ]);
    expect(calls[0]?.timeoutMs).toBe(180_000);
    expect(calls[0]?.env.PI_CODING_AGENT_DIR).toBe(key);
    expect(calls[0]?.env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(report).toMatchObject({ outcome: "ok", installed: ["n"], removed: ["npm:p"] });
    expect(report.failures).toEqual([]);
    const slice = await stateOf(home, key);
    expect(slice?.offered.p).toBeUndefined();
    expect(slice?.failures.p).toBeUndefined();
    expect(slice?.offered.n).toBeDefined();
  });

  it("a failed remove keeps `offered`, records the failure with action remove and reason remove_failed, and still runs the installs", async () => {
    const { home, config, key } = await seed(["p"], ["npm:p"]);
    const report = await executePlan(planOf([action("n")]), {
      home,
      piHomeKey: key,
      config,
      spawn: failRemove,
      logger: silentLogger(),
      removals: { removals: [removalOf("p")], kept: [], forget: [] },
    });

    expect(report.outcome).toBe("partial");
    expect(report.removed).toBeUndefined();
    expect(report.installed).toEqual(["n"]);
    expect(report.failures).toEqual([
      {
        identity: "p",
        source: "npm:p",
        pack: "science",
        reason: "remove_failed",
        action: "remove",
        message: "EACCES: permission denied",
      },
    ]);
    const slice = await stateOf(home, key);
    expect(slice?.offered.p).toEqual(offeredOf("p"));
    expect(slice?.failures.p).toMatchObject({ reason: "remove_failed", attempts: 2 });
  });

  it("a timeout is reported as `timeout`, a throwing seam as `spawn_failed`; neither reads settings.json for absence", async () => {
    const { home, config, key } = await seed(["p", "q"], []);
    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: key,
      config,
      spawn: timeoutThenThrow,
      logger: silentLogger(),
      removals: { removals: [removalOf("p"), removalOf("q")], kept: [], forget: [] },
    });

    expect(report.outcome).toBe("failed");
    expect(report.failures.map((f) => [f.identity, f.action, f.reason])).toEqual([
      ["p", "remove", "timeout"],
      ["q", "remove", "spawn_failed"],
    ]);
    const slice = await stateOf(home, key);
    expect(Object.keys(slice?.offered ?? {}).toSorted()).toEqual(["p", "q"]);
  });

  it("a non-zero exit with the package already absent from settings.json is a success (pi exits 1: no matching package)", async () => {
    const { home, config, key } = await seed(["p"], []); // settings.json holds nothing
    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: key,
      config,
      spawn: alreadyAbsent,
      logger: silentLogger(),
      removals: { removals: [removalOf("p")], kept: [], forget: [] },
    });

    expect(report).toMatchObject({ outcome: "ok", removed: ["npm:p"], failures: [] });
    expect((await stateOf(home, key))?.offered.p).toBeUndefined();
  });

  it("a non-zero exit with the package still in settings.json stays a failure", async () => {
    const { home, config, key } = await seed(["p"], ["npm:p"]);

    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: key,
      config,
      spawn: async () => ({ exitCode: 1, stderr: "boom" }),
      logger: silentLogger(),
      removals: { removals: [removalOf("p")], kept: [], forget: [] },
    });

    expect(report.outcome).toBe("failed");
    expect(report.failures[0]).toMatchObject({ action: "remove", reason: "remove_failed" });
  });

  it("kept entries are named in the report (redacted) and forget deletes records, with nothing spawned", async () => {
    const { home, config, key } = await seed(["p"], ["npm:p@1.0.0"]);
    const spawn = vi.fn<InstallSpawn>();

    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: key,
      config,
      spawn,
      logger: silentLogger(),
      removals: {
        removals: [],
        kept: [
          { identity: "p", pack: "science", source: "git:https://tok:secret@example.com/o/p" },
        ],
        forget: ["p"],
      },
    });

    expect(spawn).not.toHaveBeenCalled();
    expect(report.outcome).toBe("noop");
    expect(report.kept).toHaveLength(1);
    expect(JSON.stringify(report.kept)).not.toContain("secret");
    const slice = await stateOf(home, key);
    expect(slice?.offered.p).toBeUndefined();
    expect(slice?.failures.p).toBeUndefined();
  });

  it("an empty removal plan changes nothing: noop, no state read", async () => {
    const home = await tempHome();
    const report = await executePlan(planOf([]), {
      home,
      piHomeKey: PI_HOME_KEY,
      config: CONFIG,
      spawn: vi.fn<InstallSpawn>(),
      logger: silentLogger(),
      removals: NO_REMOVALS,
    });
    expect(report).toMatchObject({ outcome: "noop", installed: [], failures: [] });
  });

  it("a stop aborts the run after the remove in flight: not recorded as a failure, executePlan rejects", async () => {
    const { home, config, key } = await seed(["p", "q"], ["npm:p", "npm:q"]);
    const controller = new AbortController();
    const calls: string[] = [];
    const spawn: InstallSpawn = async ({ command }) => {
      calls.push(command.at(-1) as string);
      controller.abort(new Error("stopping"));
      return { exitCode: null, stderr: "", timedOut: false };
    };

    await expect(
      executePlan(planOf([action("n")]), {
        home,
        piHomeKey: key,
        config,
        spawn,
        signal: controller.signal,
        logger: silentLogger(),
        removals: { removals: [removalOf("p"), removalOf("q")], kept: [], forget: [] },
      }),
    ).rejects.toThrow("stopping");
    expect(calls).toEqual(["npm:p"]);
    const slice = await stateOf(home, key);
    expect(slice?.offered.p).toBeDefined();
    expect(slice?.failures.p).toMatchObject({ attempts: 1 }); // the seeded one, no new failure
  });
});
