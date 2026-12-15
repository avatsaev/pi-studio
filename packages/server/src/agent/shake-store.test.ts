import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  agentShakeDir,
  removeAgentShake,
  SHAKE_FOLDER_CAP_BYTES,
  shakeDir,
  ShakeCapExceededError,
  sweepShake,
  writeSpill,
} from "./shake-store.js";

const homes: string[] = [];

function newHome(): string {
  const home = mkdtempSync(join(tmpdir(), "pi-studio-shake-store-"));
  homes.push(home);
  return home;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

describe("writeSpill", () => {
  it("keeps every region's original text under its number and returns the absolute path", async () => {
    const home = newHome();
    const path = await writeSpill(home, "a1", "s1", [
      { label: "bash `ls`", text: "one\ntwo" },
      { label: "read x.ts", text: "three" },
    ]);
    expect(path).toBe(join(agentShakeDir(home, "a1"), "s1.log"));
    const text = readFileSync(path, "utf8");
    expect(text).toContain("region 1 — bash `ls`");
    expect(text).toContain("region 2 — read x.ts");
    expect(text.indexOf("one\ntwo")).toBeGreaterThan(text.indexOf("region 1"));
    expect(text.indexOf("one\ntwo")).toBeLessThan(text.indexOf("region 2"));
    expect(text.indexOf("three")).toBeGreaterThan(text.indexOf("region 2"));
  });

  it("leaves no file under any name when the rename fails", async () => {
    const home = newHome();
    // The final name is a non-empty directory, so the rename cannot replace it.
    const blocker = join(agentShakeDir(home, "a1"), "s1.log");
    mkdirSync(blocker, { recursive: true });
    writeFileSync(join(blocker, "keep"), "x");
    await expect(writeSpill(home, "a1", "s1", [{ label: "l", text: "t" }])).rejects.toThrow();
    expect(readdirSync(agentShakeDir(home, "a1"))).toEqual(["s1.log"]);
  });

  it("refuses a shake id that is not a plain file name", async () => {
    const home = newHome();
    await expect(writeSpill(home, "a1", "../x", [])).rejects.toThrow(/invalid shake id/);
    expect(existsSync(shakeDir(home))).toBe(false);
  });

  it("refuses with cap_exceeded and writes nothing when the folder would pass the cap", async () => {
    const home = newHome();
    const dir = agentShakeDir(home, "a1");
    mkdirSync(dir, { recursive: true });
    // A sparse file counts its full size without using the disk.
    const big = join(dir, "old.log");
    writeFileSync(big, "");
    truncateSync(big, SHAKE_FOLDER_CAP_BYTES - 5);
    const err = await writeSpill(home, "a1", "s2", [{ label: "l", text: "0123456789" }]).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ShakeCapExceededError);
    expect((err as ShakeCapExceededError).code).toBe("cap_exceeded");
    expect(readdirSync(dir)).toEqual(["old.log"]);
  });
});

describe("removeAgentShake", () => {
  it("removes the agent's folder and nobody else's", async () => {
    const home = newHome();
    await writeSpill(home, "gone", "s", [{ label: "l", text: "t" }]);
    await writeSpill(home, "kept", "s", [{ label: "l", text: "t" }]);
    await removeAgentShake(home, "gone");
    expect(existsSync(agentShakeDir(home, "gone"))).toBe(false);
    expect(existsSync(agentShakeDir(home, "kept"))).toBe(true);
  });

  it("logs a failure and does not throw", async () => {
    const home = newHome();
    writeFileSync(join(home, "shake"), "not a folder");
    const warn = vi.fn();
    await expect(removeAgentShake(home, "a1", { warn })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("sweepShake", () => {
  it("removes folders no agent owns and keeps the ones a fork lists", async () => {
    const home = newHome();
    for (const id of ["live", "source", "orphan"]) {
      await writeSpill(home, id, "s", [{ label: "l", text: "t" }]);
    }
    const owned = new Set(["live", "source"]);
    const removed = await sweepShake(home, { hasAgent: (id) => owned.has(id) });
    expect(removed).toBe(1);
    expect(readdirSync(shakeDir(home)).toSorted()).toEqual(["live", "source"]);
  });

  it("stops before the next folder once the daemon is closing", async () => {
    const home = newHome();
    await writeSpill(home, "a", "s", [{ label: "l", text: "t" }]);
    await writeSpill(home, "b", "s", [{ label: "l", text: "t" }]);
    expect(await sweepShake(home, { hasAgent: () => false, stopped: () => true })).toBe(0);
    expect(readdirSync(shakeDir(home))).toHaveLength(2);
  });

  it("is quiet when nothing was ever shaken", async () => {
    const warn = vi.fn();
    expect(
      await sweepShake(newHome(), { hasAgent: () => false, logger: { warn, info: vi.fn() } }),
    ).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });
});
