import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { agentFiguresDir, figuresDir, removeAgentFigures, sweepFigures } from "./figure-store.js";

const homes: string[] = [];

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "pi-studio-figure-store-"));
  homes.push(home);
  return home;
}

/** A folder `figures/<agentId>/` holding one file. */
function figureFolder(home: string, agentId: string): string {
  const folder = agentFiguresDir(home, agentId);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${"a".repeat(64)}.png`), "x");
  return folder;
}

afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("paths", () => {
  it("keeps one folder per agent under <home>/figures", () => {
    expect(figuresDir("/h")).toBe(join("/h", "figures"));
    expect(agentFiguresDir("/h", "a1")).toBe(join("/h", "figures", "a1"));
  });
});

describe("removeAgentFigures", () => {
  it("removes the agent's folder and nobody else's", async () => {
    const home = newHome();
    const gone = figureFolder(home, "gone");
    const kept = figureFolder(home, "kept");
    await removeAgentFigures(home, "gone");
    expect(existsSync(gone)).toBe(false);
    expect(existsSync(kept)).toBe(true);
  });

  it("is quiet for an agent that never showed a figure", async () => {
    const warn = vi.fn();
    await removeAgentFigures(newHome(), "nothing", { warn });
    expect(warn).not.toHaveBeenCalled();
  });

  it("logs a failure and does not throw", async () => {
    const home = newHome();
    // `figures` is a file, so the agent's folder path cannot be reached: rm fails with ENOTDIR.
    writeFileSync(join(home, "figures"), "not a folder");
    const warn = vi.fn();
    await expect(removeAgentFigures(home, "a1", { warn })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("sweepFigures", () => {
  it("removes folders no agent owns and keeps the others", async () => {
    const home = newHome();
    const live = figureFolder(home, "live");
    const archived = figureFolder(home, "archived");
    const orphan = figureFolder(home, "orphan");
    const stray = join(figuresDir(home), "stray.txt");
    writeFileSync(stray, "x");

    const removed = await sweepFigures(home, {
      hasAgent: (id) => id === "live" || id === "archived",
    });

    expect(removed).toBe(2);
    expect(existsSync(live)).toBe(true);
    expect(existsSync(archived)).toBe(true);
    expect(existsSync(orphan)).toBe(false);
    expect(existsSync(stray)).toBe(false);
  });

  it("asks about each folder as it reaches it, so an agent created during the sweep keeps its folder", async () => {
    const home = newHome();
    figureFolder(home, "one");
    figureFolder(home, "two");
    const asked: string[] = [];
    const created = new Set<string>();
    const removed = await sweepFigures(home, {
      hasAgent: (id) => {
        asked.push(id);
        const known = created.has(id);
        // Both agents are created right after the first folder is judged.
        if (asked.length === 1) for (const name of ["one", "two"]) created.add(name);
        return known;
      },
    });
    expect(removed).toBe(1);
    expect(existsSync(agentFiguresDir(home, asked[0]!))).toBe(false);
    expect(existsSync(agentFiguresDir(home, asked[1]!))).toBe(true);
  });

  it("does nothing when there is no figures folder", async () => {
    const warn = vi.fn();
    expect(
      await sweepFigures(newHome(), { hasAgent: () => false, logger: { warn, info: vi.fn() } }),
    ).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it("stops before the next folder once the daemon is shutting down", async () => {
    const home = newHome();
    figureFolder(home, "one");
    figureFolder(home, "two");
    let calls = 0;
    const removed = await sweepFigures(home, {
      hasAgent: () => false,
      stopped: () => calls++ >= 1,
    });
    expect(removed).toBe(1);
  });

  it("logs a failed listing once and returns", async () => {
    const home = newHome();
    writeFileSync(join(home, "figures"), "not a folder");
    const warn = vi.fn();
    expect(
      await sweepFigures(home, { hasAgent: () => false, logger: { warn, info: vi.fn() } }),
    ).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
