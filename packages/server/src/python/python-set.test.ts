import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  BINARY_LOCK_PATH,
  buildPythonSet,
  computeSetId,
  lockPath,
  PYTHON_TARGETS,
  PYTHON_VERSION,
  pinnedPythonSet,
  targetFor,
  UV_ARCHIVES,
  UV_VERSION,
  type PythonSetParts,
  type PythonTarget,
} from "./python-set.js";

const LOCK_FILE = fileURLToPath(new URL("./requirements.lock", import.meta.url));

/** The lock's requirement blocks: a `name==version \` line followed by its `--hash=` lines. */
function requirementBlocks(lock: string): { name: string; hashes: string[] }[] {
  const blocks: { name: string; hashes: string[] }[] = [];
  for (const line of lock.split("\n")) {
    const requirement = /^([A-Za-z0-9._-]+)==\S+/.exec(line);
    if (requirement?.[1] !== undefined) blocks.push({ name: requirement[1], hashes: [] });
    else if (/^\s+--hash=sha256:[0-9a-f]{64}( \\)?$/.test(line)) blocks.at(-1)?.hashes.push(line);
    else if (line.trim() !== "" && !line.startsWith("#"))
      throw new Error(`unexpected line: ${line}`);
  }
  return blocks;
}

function parts(
  lock = "numpy==2.0.0 \\\n    --hash=sha256:" + "a".repeat(64) + "\n",
): PythonSetParts {
  return { uvVersion: UV_VERSION, uvArchives: UV_ARCHIVES, pythonVersion: PYTHON_VERSION, lock };
}

describe("the pinned uv", () => {
  it("has a versioned GitHub URL, a SHA-256 and an executable path for every target", () => {
    expect(PYTHON_TARGETS).toHaveLength(4);
    for (const target of PYTHON_TARGETS) {
      const archive = UV_ARCHIVES[target];
      expect(archive.url).toMatch(
        new RegExp(
          `^https://github\\.com/astral-sh/uv/releases/download/${UV_VERSION.replaceAll(".", "\\.")}/uv-[a-z0-9_-]+\\.tar\\.gz$`,
        ),
      );
      expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(archive.entry).toBe(
        `${archive.url.slice(archive.url.lastIndexOf("/") + 1).replace(/\.tar\.gz$/, "")}/uv`,
      );
    }
    expect(new Set(PYTHON_TARGETS.map((target) => UV_ARCHIVES[target].sha256)).size).toBe(4);
  });

  it("names the target's own platform", () => {
    const triples: Record<PythonTarget, string> = {
      "linux-x64": "x86_64-unknown-linux-musl",
      "linux-arm64": "aarch64-unknown-linux-musl",
      "darwin-arm64": "aarch64-apple-darwin",
      "darwin-x64": "x86_64-apple-darwin",
    };
    for (const target of PYTHON_TARGETS) {
      expect(UV_ARCHIVES[target].url.endsWith(`/uv-${triples[target]}.tar.gz`)).toBe(true);
    }
  });

  it("pins an exact CPython 3.13", () => {
    expect(UV_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(PYTHON_VERSION).toMatch(/^3\.13\.\d+$/);
  });
});

describe("requirements.lock", () => {
  const lock = readFileSync(LOCK_FILE, "utf8");
  const blocks = requirementBlocks(lock);

  it("names numpy, pandas and Matplotlib", () => {
    const names = blocks.map((block) => block.name);
    expect(names).toEqual(expect.arrayContaining(["numpy", "pandas", "matplotlib"]));
  });

  it("pins every requirement to a version and a hash of every file", () => {
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const block of blocks) expect(block.hashes.length, block.name).toBeGreaterThan(0);
    expect(lock).not.toMatch(/^[^#\n]*(--index-url|--extra-index-url|--find-links|git\+|https?:)/m);
  });

  it("has no RDKit", () => {
    expect(blocks.map((block) => block.name.toLowerCase())).not.toContain("rdkit");
  });

  it("is the file the module reads", () => {
    expect(lockPath({ isBinary: false, execPath: "/x/node" })).toBe(LOCK_FILE);
    expect(pinnedPythonSet().lock).toBe(lock);
  });
});

describe("setId", () => {
  const base = computeSetId(parts());

  it("is 16 hex digits and stable", () => {
    expect(base).toMatch(/^[0-9a-f]{16}$/);
    expect(computeSetId(parts())).toBe(base);
    expect(buildPythonSet(readFileSync(LOCK_FILE, "utf8")).setId).toBe(pinnedPythonSet().setId);
  });

  it("changes with the uv version", () => {
    expect(computeSetId({ ...parts(), uvVersion: "0.13.14" })).not.toBe(base);
  });

  it("changes with the Python version", () => {
    expect(computeSetId({ ...parts(), pythonVersion: "3.13.19" })).not.toBe(base);
  });

  it.each(PYTHON_TARGETS)("changes with the %s uv archive's hash, URL or entry", (target) => {
    const archive = UV_ARCHIVES[target];
    for (const changed of [
      { ...archive, sha256: "0".repeat(64) },
      { ...archive, url: `${archive.url}?x` },
      { ...archive, entry: `${archive.entry}x` },
    ]) {
      expect(
        computeSetId({ ...parts(), uvArchives: { ...UV_ARCHIVES, [target]: changed } }),
      ).not.toBe(base);
    }
  });

  it("changes with a requirement or a hash of the lock", () => {
    const lock = parts().lock;
    expect(computeSetId(parts(lock.replace("2.0.0", "2.0.1")))).not.toBe(base);
    expect(computeSetId(parts(lock.replace(/a/g, "b")))).not.toBe(base);
    expect(
      computeSetId(parts(`${lock}pandas==3.0.0 \\\n    --hash=sha256:${"c".repeat(64)}\n`)),
    ).not.toBe(base);
  });

  it("does not change with the lock's comments or blank lines", () => {
    const lock = parts().lock;
    expect(computeSetId(parts(`# regenerated with a newer note\n\n${lock}\n# end\n`))).toBe(base);
  });
});

describe("lockPath", () => {
  it("is beside the module on Node", () => {
    expect(
      lockPath(
        { isBinary: false, execPath: "/usr/bin/node" },
        "file:///srv/dist/python/python-set.js",
      ),
    ).toBe(join("/srv/dist/python", "requirements.lock"));
  });

  it("is in the version folder beside the executable in the binary", () => {
    expect(BINARY_LOCK_PATH).toBe("python-set/requirements.lock");
    expect(lockPath({ isBinary: true, execPath: "/home/u/.pi-studio/bin/0.3.22/pi-studio" })).toBe(
      join("/home/u/.pi-studio/bin/0.3.22", BINARY_LOCK_PATH),
    );
  });
});

describe("targetFor", () => {
  it("maps the four supported platform and architecture pairs", () => {
    expect(targetFor("linux", "x64")).toBe("linux-x64");
    expect(targetFor("linux", "arm64")).toBe("linux-arm64");
    expect(targetFor("darwin", "arm64")).toBe("darwin-arm64");
    expect(targetFor("darwin", "x64")).toBe("darwin-x64");
  });

  it("has none for Windows or other CPUs", () => {
    expect(targetFor("win32", "x64")).toBeNull();
    expect(targetFor("linux", "ia32")).toBeNull();
    expect(targetFor("linux", "ppc64")).toBeNull();
    expect(targetFor("freebsd", "x64")).toBeNull();
  });
});
