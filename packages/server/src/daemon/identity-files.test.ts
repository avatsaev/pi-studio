import type * as NodeFs from "node:fs";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { recordingLogger } from "../test-support/recording-logger.js";
import { removeDaemonKeypair, resolveServerId } from "./identity-files.js";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return { ...actual, renameSync: vi.fn(actual.renameSync) };
});

const actualRename = (await vi.importActual<typeof NodeFs>("node:fs")).renameSync;

function tmpHome(): string {
  return mkdtempSync(join(tmpdir(), "pi-studio-identity-"));
}

/** The names in `home` that hold a set-aside copy of `name`. */
function setAside(home: string, name: string): string[] {
  return readdirSync(home).filter((entry) => entry.startsWith(`${name}.corrupt-`));
}

beforeEach(() => {
  vi.stubEnv("PI_STUDIO_SERVER_ID", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(renameSync).mockImplementation(actualRename);
});

describe("removeDaemonKeypair", () => {
  it("deletes the old secret key and is quiet when there is none", () => {
    const home = tmpHome();
    const path = join(home, "daemon-keypair.json");
    writeFileSync(path, "secret");
    const { logger, lines } = recordingLogger();

    removeDaemonKeypair(home, logger);
    removeDaemonKeypair(home, logger);

    expect(readdirSync(home)).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe("resolveServerId", () => {
  it("creates a missing id quietly and returns the same one on the next start", () => {
    const home = tmpHome();
    const { logger, lines } = recordingLogger();

    const id = resolveServerId(home, logger);

    expect(readFileSync(join(home, "server-id"), "utf8")).toBe(id);
    expect(resolveServerId(home, logger)).toBe(id);
    expect(readdirSync(home)).toEqual(["server-id"]);
    expect(lines).toEqual([]);
  });

  it("an override wins and nothing is written", () => {
    const home = tmpHome();

    expect(resolveServerId(home, recordingLogger().logger, "srv_fixed")).toBe("srv_fixed");

    expect(readdirSync(home)).toEqual([]);
  });

  it.each([
    ["empty", ""],
    ["blank", "  \n"],
  ])("an %s id file is set aside, replaced, and logged once", (_name, bytes) => {
    const home = tmpHome();
    const path = join(home, "server-id");
    writeFileSync(path, bytes);
    const { logger, lines } = recordingLogger();

    const id = resolveServerId(home, logger);

    const [aside, ...rest] = setAside(home, "server-id");
    expect(rest).toEqual([]);
    expect(readFileSync(join(home, aside!), "utf8")).toBe(bytes);
    expect(readFileSync(path, "utf8")).toBe(id);
    expect(id).not.toBe("");
    expect(lines).toEqual([
      expect.objectContaining({
        level: "error",
        obj: expect.objectContaining({ path, quarantinedTo: join(home, aside!) }),
      }),
    ]);
  });

  it("a damaged file that cannot be set aside stays as it is and nothing is written over it", () => {
    const home = tmpHome();
    const path = join(home, "server-id");
    writeFileSync(path, "  ");
    vi.mocked(renameSync).mockImplementation(() => {
      throw new Error("rename refused");
    });
    const { logger, lines } = recordingLogger();

    expect(resolveServerId(home, logger)).not.toBe("");

    expect(readFileSync(path, "utf8")).toBe("  ");
    expect(readdirSync(home)).toEqual(["server-id"]);
    expect(lines).toEqual([
      expect.objectContaining({ level: "error", obj: expect.objectContaining({ path }) }),
    ]);
  });

  it("a crash before the rename leaves no temp file", () => {
    const home = tmpHome();
    vi.mocked(renameSync).mockImplementation(() => {
      throw new Error("crash before rename");
    });

    resolveServerId(home, recordingLogger().logger);

    expect(readdirSync(home)).toEqual([]);
  });

  it("an id that cannot be read is set aside and replaced", () => {
    const home = tmpHome();
    const path = join(home, "server-id");
    mkdirSync(path);
    const { logger, lines } = recordingLogger();

    const id = resolveServerId(home, logger);

    expect(setAside(home, "server-id")).toHaveLength(1);
    expect(readFileSync(path, "utf8")).toBe(id);
    expect(lines.filter((l) => l.level === "error")).toHaveLength(1);
  });

  it("a home where the id cannot be written: the failure is logged and the id is used for this run", () => {
    const home = tmpHome();
    const blocker = join(home, "blocker");
    writeFileSync(blocker, "a file, so nothing can be created below it");
    const { logger, lines } = recordingLogger();

    const id = resolveServerId(join(blocker, "home"), logger);

    expect(id).toEqual(expect.any(String));
    expect(id).not.toBe("");
    expect(lines).toEqual([
      expect.objectContaining({
        level: "error",
        msg: expect.stringContaining("server id could not be written"),
      }),
    ]);
  });
});
