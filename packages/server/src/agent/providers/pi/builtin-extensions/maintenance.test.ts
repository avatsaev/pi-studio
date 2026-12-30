import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONTEXT_SETTINGS_ENV as DAEMON_SETTINGS_ENV } from "../../../../context/context-settings-state.js";
import {
  formatSpill as daemonFormatSpill,
  SHAKE_DIR_ENV as DAEMON_SHAKE_DIR_ENV,
  SHAKE_FOLDER_CAP_BYTES,
  writeSpill as daemonWriteSpill,
} from "../../../shake-store.js";
import {
  AGENT_ID_ENV,
  CONTEXT_SETTINGS_ENV,
  createMaintenanceExtension,
  DEFAULT_SETTINGS,
  formatSpill,
  MAINTENANCE_STATUS_KEY,
  parseSettings,
  recoveryBand,
  REFRESH_MODELS_COMMAND,
  RELOAD_COMMAND,
  SHAKE_DIR_ENV,
  SHAKE_MARKER_TYPE,
  shouldCancelThreshold,
  SPILL_FOLDER_CAP_BYTES,
  triggerTokens,
  writeSpill,
  type CompactionSettings,
} from "./maintenance.js";
import {
  REFRESH_MODELS_COMMAND as DAEMON_REFRESH_MODELS_COMMAND,
  RELOAD_COMMAND as DAEMON_RELOAD_COMMAND,
} from "../agent.js";
import { SHAKE_MARKER_TYPE as DAEMON_SHAKE_MARKER_TYPE } from "../session-shake.js";

const settings = (patch: Partial<CompactionSettings> = {}): CompactionSettings => ({
  ...DEFAULT_SETTINGS,
  ...patch,
});

describe("trigger math", () => {
  const window = 200_000;
  const reserve = 16_384;

  it("Default is the window less Pi's reserve (Pi's own point)", () => {
    expect(triggerTokens(settings(), window, reserve)).toBe(183_616);
    expect(triggerTokens(settings(), 10_000, reserve)).toBe(0);
  });

  it("a percentage applies to the window and replaces Default", () => {
    expect(triggerTokens(settings({ thresholdPercent: 70 }), window, reserve)).toBe(140_000);
  });

  it("a token limit wins over the percentage and Default", () => {
    expect(
      triggerTokens(settings({ thresholdPercent: 70, thresholdTokens: 100_000 }), window, reserve),
    ).toBe(100_000);
  });

  it("a token limit larger than the window never triggers", () => {
    expect(triggerTokens(settings({ thresholdTokens: 300_000 }), window, reserve)).toBe(Infinity);
    expect(triggerTokens(settings({ thresholdTokens: 200_000 }), window, reserve)).toBe(200_000);
  });

  it("the recovery band is 80 % of the trigger", () => {
    expect(recoveryBand(100_000)).toBe(80_000);
    expect(recoveryBand(Infinity)).toBe(Infinity);
  });
});

describe("cancel decision for Pi's threshold compaction", () => {
  it("cancels whenever Auto-Compact is off", () => {
    expect(shouldCancelThreshold(settings({ enabled: false }), 190_000, 183_616)).toBe(true);
    expect(
      shouldCancelThreshold(settings({ enabled: false, thresholdTokens: 50_000 }), 190_000, 50_000),
    ).toBe(true);
  });

  it("leaves Pi's own decision alone when both thresholds are Default", () => {
    expect(shouldCancelThreshold(settings(), 183_000, 183_616)).toBe(false);
    expect(shouldCancelThreshold(settings(), 190_000, 183_616)).toBe(false);
  });

  it("holds Pi's compaction back until the configured trigger, then lets it run", () => {
    const limit = settings({ thresholdTokens: 150_000 });
    expect(shouldCancelThreshold(limit, 149_999, 150_000)).toBe(true);
    expect(shouldCancelThreshold(limit, 150_000, 150_000)).toBe(false);
    const percent = settings({ thresholdPercent: 80 });
    expect(shouldCancelThreshold(percent, 100_000, 160_000)).toBe(true);
    expect(shouldCancelThreshold(percent, 170_000, 160_000)).toBe(false);
  });

  it("holds Pi's compaction back for good when the limit exceeds the window", () => {
    expect(shouldCancelThreshold(settings({ thresholdTokens: 500_000 }), 199_000, Infinity)).toBe(
      true,
    );
  });
});

describe("parseSettings", () => {
  it("reads the daemon's document", () => {
    expect(
      parseSettings(
        JSON.stringify({
          version: 1,
          compaction: {
            enabled: false,
            methodOrder: "summarize_only",
            thresholdPercent: 70,
            thresholdTokens: 100_000,
          },
        }),
      ),
    ).toEqual({
      enabled: false,
      methodOrder: "summarize_only",
      thresholdPercent: 70,
      thresholdTokens: 100_000,
    });
  });

  it("falls back to the defaults field by field", () => {
    expect(parseSettings("{}")).toEqual(DEFAULT_SETTINGS);
    expect(
      parseSettings(
        JSON.stringify({
          compaction: {
            enabled: "no",
            methodOrder: "other",
            thresholdPercent: "x",
            thresholdTokens: 0,
          },
        }),
      ),
    ).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings(JSON.stringify({ compaction: { thresholdPercent: 80 } }))).toEqual(
      settings({ thresholdPercent: 80 }),
    );
  });

  it("throws on text that is not JSON", () => {
    expect(() => parseSettings("{nope")).toThrow();
  });
});

describe("the daemon and the extension agree", () => {
  it("on the environment variable names and the marker type", () => {
    expect(CONTEXT_SETTINGS_ENV).toBe(DAEMON_SETTINGS_ENV);
    expect(SHAKE_DIR_ENV).toBe(DAEMON_SHAKE_DIR_ENV);
    expect(SHAKE_MARKER_TYPE).toBe(DAEMON_SHAKE_MARKER_TYPE);
    expect(SPILL_FOLDER_CAP_BYTES).toBe(SHAKE_FOLDER_CAP_BYTES);
    expect(REFRESH_MODELS_COMMAND).toBe(DAEMON_REFRESH_MODELS_COMMAND);
    expect(RELOAD_COMMAND).toBe(DAEMON_RELOAD_COMMAND);
  });

  it("on the spill file: same text, same place", async () => {
    const items = [
      { label: "bash (npm test)", text: "line 1\nline 2" },
      { label: "read /a.ts", text: "export const a = 1;" },
    ];
    expect(formatSpill(items)).toBe(daemonFormatSpill(items));
    const home = mkdtempSync(join(tmpdir(), "maintenance-spill-"));
    try {
      const own = await writeSpill(join(home, "own", "agent-1"), "s1", items);
      const theirs = await daemonWriteSpill(join(home, "theirs"), "agent-1", "s1", items);
      expect(own).toBe(join(home, "own", "agent-1", "s1.log"));
      expect(readFileSync(own, "utf8")).toBe(readFileSync(theirs, "utf8"));
      expect(statSync(own).mode & 0o777).toBe(0o600);
      expect(readdirSync(join(home, "own", "agent-1"))).toEqual(["s1.log"]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

// --- the extension's handlers, driven through a fake Pi -------------------------------------------------------

type Raw = Record<string, unknown>;
const lines = (n: number, tag: string): string =>
  Array.from({ length: n }, (_, i) => `${tag} line ${i} of the tool output`).join("\n");
function entry(id: string, value: Raw): SessionEntry {
  return { id, parentId: null, timestamp: "t", ...value } as unknown as SessionEntry;
}
function message(id: string, value: Raw): SessionEntry {
  return entry(id, { type: "message", message: { timestamp: 0, ...value } });
}

/** A branch whose oldest tool result (~15k tokens) sits behind a >16k-token protected tail. */
function branch(): SessionEntry[] {
  return [
    message("u1", { role: "user", content: "check things" }),
    message("a1", {
      role: "assistant",
      content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "one" } }],
    }),
    message("r1", {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: lines(2_000, "old") }],
      isError: false,
    }),
    message("a2", {
      role: "assistant",
      content: [{ type: "toolCall", id: "c2", name: "bash", arguments: { command: "two" } }],
    }),
    message("r2", {
      role: "toolResult",
      toolCallId: "c2",
      toolName: "bash",
      content: [{ type: "text", text: lines(3_000, "new") }],
      isError: false,
    }),
    message("a3", { role: "assistant", content: [{ type: "text", text: "done" }] }),
  ];
}

interface Handlers {
  turn_end: (event: Raw, ctx: unknown) => Promise<{ entries: Raw[] } | undefined>;
  agent_settled: (event: Raw, ctx: unknown) => void;
  session_before_compact: (event: Raw, ctx: unknown) => { cancel: true } | undefined;
}

interface FakeContext {
  ctx: unknown;
  statuses: Array<[string, string | undefined]>;
  compactions: number;
}

function fakeContext(state: {
  tokens: number | null;
  window?: number;
  entries?: SessionEntry[];
}): FakeContext {
  const out: FakeContext = { ctx: undefined, statuses: [], compactions: 0 };
  out.ctx = {
    cwd: "/work",
    model: { provider: "p", id: "m", contextWindow: state.window ?? 100_000 },
    sessionManager: { getBranch: () => state.entries ?? branch() },
    getContextUsage: () => ({
      tokens: state.tokens,
      contextWindow: state.window ?? 100_000,
      percent: null,
    }),
    ui: { setStatus: (key: string, text: string | undefined) => out.statuses.push([key, text]) },
    compact: () => void (out.compactions += 1),
  } satisfies Partial<Record<keyof ExtensionContext, unknown>>;
  return out;
}

const turnEnd = (extra: Raw = {}): Raw => ({
  type: "turn_end",
  outcome: "completed",
  entries: [],
  context: { contextMessages: [] },
  ...extra,
});

describe("maintenance extension", () => {
  let root: string;
  let settingsFile: string;
  let handlers: Handlers;

  const load = (): void => {
    const found: Record<string, unknown> = {};
    createMaintenanceExtension({ piReserveTokens: () => 16_384 })({
      on: (event: string, handler: unknown) => void (found[event] = handler),
      registerCommand: () => {},
    } as never);
    handlers = found as unknown as Handlers;
  };
  const write = (compaction: Raw): void => {
    writeFileSync(settingsFile, JSON.stringify({ version: 1, compaction }));
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "maintenance-test-"));
    settingsFile = join(root, "context-settings.json");
    process.env[CONTEXT_SETTINGS_ENV] = settingsFile;
    process.env[SHAKE_DIR_ENV] = join(root, "shake");
    process.env[AGENT_ID_ENV] = "agent-1";
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    load();
  });

  afterEach(() => {
    delete process.env[CONTEXT_SETTINGS_ENV];
    delete process.env[SHAKE_DIR_ENV];
    delete process.env[AGENT_ID_ENV];
    vi.restoreAllMocks();
    rmSync(root, { recursive: true, force: true });
  });

  it("looks up Pi's reserve only when the trigger is Pi's own point", async () => {
    const reserve = vi.fn(() => 16_384);
    const found: Record<string, unknown> = {};
    createMaintenanceExtension({ piReserveTokens: reserve })({
      on: (event: string, handler: unknown) => void (found[event] = handler),
      registerCommand: () => {},
    } as never);
    const own = found as unknown as Handlers;
    write({ thresholdTokens: 30_000 });
    await own.turn_end(turnEnd(), fakeContext({ tokens: 29_000 }).ctx);
    own.session_before_compact(
      { reason: "threshold", preparation: { tokensBefore: 29_000 } },
      fakeContext({ tokens: 29_000 }).ctx,
    );
    expect(reserve).not.toHaveBeenCalled();
    write({});
    await own.turn_end(turnEnd(), fakeContext({ tokens: 29_000 }).ctx);
    expect(reserve).toHaveBeenCalledTimes(1);
  });

  it("reads Pi's reserve from the effective settings Pi holds, model override first", async () => {
    const loadWith = (piSettings: Raw): Handlers => {
      const found: Record<string, unknown> = {};
      createMaintenanceExtension()({
        on: (event: string, handler: unknown) => void (found[event] = handler),
        getSettings: () => piSettings,
        registerCommand: () => {},
      } as never);
      return found as unknown as Handlers;
    };
    write({});
    const shakes = async (own: Handlers): Promise<boolean> => {
      const result = await own.turn_end(turnEnd(), fakeContext({ tokens: 60_000 }).ctx);
      return (result?.entries ?? []).some((e) => e["customType"] === SHAKE_MARKER_TYPE);
    };
    // Pi's default reserve puts the trigger at 83,616 of the 100,000 window: 60,000 is under it.
    expect(await shakes(loadWith({}))).toBe(false);
    // A 50,000 reserve for this model moves it to 50,000.
    expect(
      await shakes(
        loadWith({
          compaction: {
            reserveTokens: 10_000,
            modelOverrides: { "p/m": { reserveTokens: 50_000 } },
          },
        }),
      ),
    ).toBe(true);
  });

  it("does nothing under the trigger", async () => {
    write({ thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 29_999 });
    expect(await handlers.turn_end(turnEnd(), fake.ctx)).toBeUndefined();
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(0);
  });

  it("shakes at the turn that reaches the trigger: edits first, the auto marker last, the spill saved", async () => {
    write({ thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 30_000 });
    const result = await handlers.turn_end(
      turnEnd({ entries: [{ type: "custom", customType: "x" }] }),
      fake.ctx,
    );
    const entries = result?.entries ?? [];
    expect(entries[0]).toEqual({ type: "custom", customType: "x" });
    const edits = entries.filter((e) => e["type"] === "context_edit");
    expect(edits.map((e) => e["targetId"])).toEqual(["r1"]);
    const marker = entries.at(-1) as { customType: string; data: Raw };
    expect(marker.customType).toBe(SHAKE_MARKER_TYPE);
    expect(marker.data).toMatchObject({ auto: true, tokensBefore: 30_000, regions: 1 });
    expect(marker.data["tokensAfter"] as number).toBeLessThan(30_000);
    const spill = marker.data["spill"] as string;
    expect(spill.startsWith(join(root, "shake", "agent-1"))).toBe(true);
    expect(readFileSync(spill, "utf8")).toContain("old line 0 of the tool output");
    const replacement = edits[0]?.["replacement"] as { content: Array<{ text: string }> };
    expect(replacement.content[0]?.text).toContain(spill);
  });

  it("asks for one summary at settle when shake did not reach the recovery band, once", async () => {
    // Nothing more to shake after the first edit is applied: the reported size stays over the band.
    write({ thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 90_000 });
    const result = await handlers.turn_end(turnEnd(), fake.ctx);
    expect(result?.entries.at(-1)?.["customType"]).toBe(SHAKE_MARKER_TYPE);
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(1);
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(1);
  });

  it("skips the summary when the run was aborted, the context is unknown, or it is back under the band", async () => {
    write({ thresholdTokens: 30_000 });
    const over = fakeContext({ tokens: 90_000 });
    const settled = [
      { aborted: true, tokens: 90_000 },
      { aborted: false, tokens: null },
      { aborted: false, tokens: 10_000 },
    ];
    for (const { aborted, tokens } of settled) {
      await handlers.turn_end(turnEnd(), over.ctx);
      const after = fakeContext({ tokens });
      handlers.agent_settled({ aborted }, after.ctx);
      expect(after.compactions).toBe(0);
    }
  });

  it("summarize only: no shake, one summary at settle", async () => {
    write({ methodOrder: "summarize_only", thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 35_000 });
    expect(await handlers.turn_end(turnEnd(), fake.ctx)).toBeUndefined();
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(1);
  });

  it("Auto-Compact off: no shake, no summary", async () => {
    write({ enabled: false, thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 90_000 });
    expect(await handlers.turn_end(turnEnd(), fake.ctx)).toBeUndefined();
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(0);
  });

  it("ignores a turn that did not complete", async () => {
    write({ thresholdTokens: 30_000 });
    const fake = fakeContext({ tokens: 90_000 });
    expect(await handlers.turn_end(turnEnd({ outcome: "aborted" }), fake.ctx)).toBeUndefined();
    handlers.agent_settled({ aborted: false }, fake.ctx);
    expect(fake.compactions).toBe(0);
  });

  it("cancels Pi's threshold compaction under the trigger and marks it; lets it run over the trigger", () => {
    write({ thresholdTokens: 50_000 });
    const under = fakeContext({ tokens: 49_000 });
    expect(handlers.session_before_compact({ reason: "threshold" }, under.ctx)).toEqual({
      cancel: true,
    });
    expect(under.statuses).toEqual([[MAINTENANCE_STATUS_KEY, "cancel"]]);
    const over = fakeContext({ tokens: 50_000 });
    expect(handlers.session_before_compact({ reason: "threshold" }, over.ctx)).toBeUndefined();
    expect(over.statuses).toEqual([[MAINTENANCE_STATUS_KEY, "proceed"]]);
  });

  it("never touches overflow or manual compactions", () => {
    write({ enabled: false });
    for (const reason of ["overflow", "manual"]) {
      const fake = fakeContext({ tokens: 1_000 });
      expect(handlers.session_before_compact({ reason }, fake.ctx)).toBeUndefined();
      expect(fake.statuses).toEqual([]);
    }
  });

  it("reads the size from the compaction preparation when the usage is unknown", () => {
    write({ thresholdTokens: 50_000 });
    const fake = fakeContext({ tokens: null });
    expect(
      handlers.session_before_compact(
        { reason: "threshold", preparation: { tokensBefore: 60_000 } },
        fake.ctx,
      ),
    ).toBeUndefined();
  });

  it("applies a settings change at the next turn, keeps the last good values when the file breaks, and defaults when it is gone", async () => {
    write({ enabled: false });
    const fake = fakeContext({ tokens: 90_000 });
    expect(handlers.session_before_compact({ reason: "threshold" }, fake.ctx)).toEqual({
      cancel: true,
    });

    write({ enabled: true, thresholdTokens: 30_000 });
    // The same mtime tick could hide the rewrite; move it on explicitly.
    utimesSync(settingsFile, new Date(), new Date(Date.now() + 5_000));
    expect(handlers.session_before_compact({ reason: "threshold" }, fake.ctx)).toBeUndefined();

    writeFileSync(settingsFile, "{broken");
    utimesSync(settingsFile, new Date(), new Date(Date.now() + 10_000));
    expect(
      handlers.session_before_compact({ reason: "threshold" }, fakeContext({ tokens: 20_000 }).ctx),
    ).toEqual({
      cancel: true,
    });
    expect(process.stderr.write).toHaveBeenCalledTimes(1);

    rmSync(settingsFile);
    // Defaults: Pi's own point, never cancelled.
    expect(
      handlers.session_before_compact({ reason: "threshold" }, fakeContext({ tokens: 20_000 }).ctx),
    ).toBeUndefined();
  });

  it("skips shake, once logged, when the spill folder cannot be written", async () => {
    write({ thresholdTokens: 30_000 });
    writeFileSync(join(root, "shake"), "a file where the folder should go");
    const fake = fakeContext({ tokens: 30_000 });
    expect(await handlers.turn_end(turnEnd(), fake.ctx)).toBeUndefined();
    expect(process.stderr.write).toHaveBeenCalledTimes(1);
  });
});
