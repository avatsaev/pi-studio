import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { silentLogger } from "../logging/logger.js";
import { isAlive, killQuietly, readPid } from "../test-support/process-probe.js";
import { buildTarGz } from "../test-support/tar-fixture.js";
import { ChecksumMismatchError } from "../update/binary-install.js";
import {
  createUvDownload,
  OUTPUT_TAIL_MAX,
  spawnGroup,
  systemClock,
  systemHost,
  systemSeams,
} from "./managed-python-system.js";
import { ManagedPython, type SpawnSpec } from "./managed-python.js";
import { buildPythonSet, UV_ARCHIVES, type UvArchive } from "./python-set.js";

const dirs: string[] = [];
const pids: number[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-studio-python-system-"));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const pid of pids.splice(0)) killQuietly(pid);
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

/** A Node child that runs `script`. */
function node(script: string, env: Record<string, string> = {}, niceness = 19): SpawnSpec {
  return {
    command: process.execPath,
    args: ["-e", script],
    env: { PATH: process.env.PATH ?? "", ...env },
    cwd: tmpdir(),
    niceness,
  };
}

function groupOf(pid: number): string {
  return execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).trim();
}

describe("spawnGroup", () => {
  it("runs the command with its arguments, environment and working folder, and keeps its output", async () => {
    const cwd = tempDir();
    const proc = spawnGroup({
      ...node(
        "console.log(process.cwd(), process.env.MANAGED_PYTHON_TEST, process.argv.length); console.error('on stderr')",
        { MANAGED_PYTHON_TEST: "value" },
      ),
      cwd,
    });
    expect(await proc.exited).toEqual({ code: 0, signal: null });
    const output = proc.output();
    expect(output).toContain(`${cwd.replace(/^\/private/, "")}`.slice(-12));
    expect(output).toContain("value");
    expect(output).toContain("on stderr");
  });

  it("does not hand the daemon's environment to the child unless it is in the spec", async () => {
    process.env.MANAGED_PYTHON_LEAK = "leak";
    try {
      const proc = spawnGroup(node("console.log(process.env.MANAGED_PYTHON_LEAK ?? 'absent')"));
      await proc.exited;
      expect(proc.output().trim()).toBe("absent");
    } finally {
      delete process.env.MANAGED_PYTHON_LEAK;
    }
  });

  it("reports an exit code and a signal", async () => {
    expect(await spawnGroup(node("process.exit(3)")).exited).toEqual({ code: 3, signal: null });
    const killed = spawnGroup(node("setTimeout(() => {}, 60000)"));
    killed.signalGroup("SIGKILL");
    expect(await killed.exited).toEqual({ code: null, signal: "SIGKILL" });
  });

  it("rejects when the program does not exist, and signalling an ended process is harmless", async () => {
    const missing = spawnGroup({ ...node(""), command: "/nonexistent/managed-python-uv" });
    await expect(missing.exited).rejects.toMatchObject({ code: "ENOENT" });
    missing.signalGroup("SIGTERM");

    const done = spawnGroup(node("process.exit(0)"));
    await done.exited;
    expect(() => done.signalGroup("SIGKILL")).not.toThrow();
  });

  it("sets the niceness of the process, which what it starts inherits", async () => {
    // The set happens just after the start: the script waits for it, then asks a grandchild too.
    const script = `
      const { spawn } = require("node:child_process");
      const os = require("node:os");
      const deadline = Date.now() + 5000;
      (function wait() {
        if (os.getPriority() !== 19 && Date.now() < deadline) return setImmediate(wait);
        const child = spawn(process.execPath, ["-e", "console.log(require('node:os').getPriority())"], { stdio: "inherit" });
        console.log("parent", os.getPriority());
        child.on("exit", () => process.exit(0));
      })();
    `;
    const proc = spawnGroup(node(script));
    await proc.exited;
    const lines = proc.output().trim().split("\n");
    expect(lines).toContain("parent 19");
    expect(lines).toContain("19");
  });

  it("makes the process the leader of its own group and signals the whole group", async () => {
    const dir = tempDir();
    const grandchildPid = join(dir, "grandchild.pid");
    const script = `
      const { spawn } = require("node:child_process");
      const fs = require("node:fs");
      const child = spawn("sh", ["-c", "echo $$ > ${grandchildPid}; exec sleep 60"], { stdio: "ignore" });
      setTimeout(() => {}, 60000);
    `;
    const proc = spawnGroup(node(script));
    const leader = proc.pid ?? 0;
    pids.push(leader);
    const grandchild = await readPid(grandchildPid);
    pids.push(grandchild);

    expect(groupOf(leader)).toBe(String(leader));
    expect(groupOf(grandchild)).toBe(String(leader));
    expect(groupOf(process.pid)).not.toBe(String(leader));

    proc.signalGroup("SIGTERM");
    await proc.exited;
    await vi.waitFor(() => expect(isAlive(grandchild)).toBe(false), { timeout: 5_000 });
  });

  it("keeps only the last 64 KiB of output, from a whole token", async () => {
    const proc = spawnGroup(
      node(
        "for (let i = 0; i < 40000; i++) process.stdout.write('token' + i + ' '); process.stdout.write('the end')",
      ),
    );
    await proc.exited;
    const output = proc.output();
    expect(output.length).toBeLessThanOrEqual(OUTPUT_TAIL_MAX);
    expect(output.length).toBeGreaterThan(OUTPUT_TAIL_MAX - 20);
    expect(output.endsWith("token39999 the end")).toBe(true);
    // A cut credential would not be recognised by the redactor: the leading partial token is gone.
    expect(output.startsWith("token")).toBe(true);
  });

  it("ends when the leader ends even though a child kept its pipes open", async () => {
    const dir = tempDir();
    const pidFile = join(dir, "holder.pid");
    const script = `
      const { spawn } = require("node:child_process");
      spawn("sh", ["-c", "echo $$ > ${pidFile}; exec sleep 60"], { stdio: ["ignore", "inherit", "inherit"], detached: true }).unref();
      setTimeout(() => process.exit(0), 100);
    `;
    const proc = spawnGroup(node(script));
    pids.push(await readPid(pidFile));
    expect(await proc.exited).toEqual({ code: 0, signal: null });
  });
});

const body = Buffer.from("the archive bytes");
const sha = createHash("sha256").update(body).digest("hex");

function archive(sha256: string): UvArchive {
  return { url: "https://example.test/uv.tar.gz", sha256, entry: "uv/uv" };
}

const respond: typeof fetch = async () => new Response(body);
const notFound: typeof fetch = async () => new Response("no", { status: 404 });
const hang: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) reject(new Error("aborted"));
    signal?.addEventListener("abort", () => reject(new Error("aborted")));
  });

describe("createUvDownload", () => {
  it("streams the file to disk and accepts the pinned hash, with no announced size", async () => {
    const file = join(tempDir(), "uv.tar.gz");
    await createUvDownload(respond)(archive(sha), file, new AbortController().signal);
    expect(readFileSync(file)).toEqual(body);
  });

  it("refuses a file that is not the pinned one with a ChecksumMismatchError", async () => {
    const file = join(tempDir(), "uv.tar.gz");
    await expect(
      createUvDownload(respond)(archive("0".repeat(64)), file, new AbortController().signal),
    ).rejects.toBeInstanceOf(ChecksumMismatchError);
  });

  it("fails on an HTTP error status", async () => {
    const file = join(tempDir(), "uv.tar.gz");
    await expect(
      createUvDownload(notFound)(archive(sha), file, new AbortController().signal),
    ).rejects.toThrow(/HTTP 404/);
  });

  it("ends when the caller's signal aborts", async () => {
    const file = join(tempDir(), "uv.tar.gz");
    const controller = new AbortController();
    const pending = createUvDownload(hang)(archive(sha), file, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow(/download failed/);
  });
});

describe("systemHost and systemClock", () => {
  it("finds a program on the given PATH and says null for one that is not there", async () => {
    const dir = tempDir();
    const program = join(dir, "python3");
    writeFileSync(program, "#!/bin/sh\n");
    chmodSync(program, 0o755);
    expect(await systemHost({ PATH: dir }).which("python3")).toBe(program);
    expect(await systemHost({ PATH: dir }).which("not-a-program")).toBeNull();
    expect(await systemHost({ PATH: "" }).which("python3")).toBeNull();
  });

  it("reads the free space of a folder and the host's figures", async () => {
    const host = systemHost();
    expect(await host.freeBytes(tmpdir())).toBeGreaterThan(0);
    const { load1, cpus, availableBytes } = host.figures();
    expect(load1).toBeGreaterThanOrEqual(0);
    expect(cpus).toBeGreaterThanOrEqual(1);
    expect(availableBytes).toBeGreaterThan(0);
  });

  it("names the glibc version of a Linux host as major.minor and has none elsewhere", async () => {
    const glibc = await systemHost().glibc();
    if (process.platform === "linux") expect(glibc === null || /^\d+\.\d+$/.test(glibc)).toBe(true);
    else expect(glibc).toBeNull();
  });

  it("runs a timer once and cancels it", () => {
    vi.useFakeTimers();
    try {
      const fired = vi.fn();
      const cancelled = vi.fn();
      systemClock.after(10, fired);
      systemClock.after(10, cancelled)();
      vi.advanceTimersByTime(100);
      expect(fired).toHaveBeenCalledTimes(1);
      expect(cancelled).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("an install through real processes", () => {
  it("runs the probe, uv's two steps and the import check as real children, and ends ready", async () => {
    const home = tempDir();
    const bin = tempDir();
    // A `python3` with none of the packages, and a `uv` that builds an environment whose Python imports them.
    const python3 = join(bin, "python3");
    writeFileSync(python3, "#!/bin/sh\necho 'PI_STUDIO_PROBE 0 0 0'\n");
    chmodSync(python3, 0o755);
    const uvScript = [
      "#!/bin/sh",
      'echo "$@ nice=$(ps -o ni= -p $$ | tr -d " ") cache=$UV_CACHE_DIR no_build=$UV_NO_BUILD" >> "$MP_TEST_LOG"',
      'if [ "$1" = venv ]; then',
      "  for last; do :; done",
      '  mkdir -p "$last/bin"',
      '  printf "#!/bin/sh\\nexit 0\\n" > "$last/bin/python"',
      '  chmod +x "$last/bin/python"',
      "fi",
      "",
    ].join("\n");
    const uv = UV_ARCHIVES[hostTarget()];
    const log = join(home, "uv.log");
    const set = buildPythonSet("numpy==2.0.0 --hash=sha256:aa\n");
    const mp = new ManagedPython({
      ...systemSeams({ PATH: `${bin}:${process.env.PATH ?? ""}` }),
      download: async (_archive, file) => {
        writeFileSync(file, buildTarGz([{ name: uv.entry, content: uvScript, mode: 0o755 }]));
      },
      host: {
        ...systemSeams().host,
        glibc: () => Promise.resolve("2.35"),
        which: () => Promise.resolve(python3),
        freeBytes: () => Promise.resolve(10 * 1024 ** 3),
      },
      home,
      logger: silentLogger(),
      managed: true,
      set,
      env: { PATH: process.env.PATH ?? "", MP_TEST_LOG: log },
    });

    const status = await mp.ensure("manual");

    expect(status).toMatchObject({ state: "ready", setId: set.setId });
    const lines = readFileSync(log, "utf8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("venv --no-project --managed-python --python");
    expect(lines[1]).toContain("pip install --python");
    for (const line of lines) {
      expect(line).toContain("nice=19");
      expect(line).toContain(`cache=${join(home, "python", "tmp", "cache")}`);
      expect(line).toContain("no_build=1");
    }
    expect(existsSync(join(home, "python", "current", "bin", "python"))).toBe(true);
    expect(existsSync(join(home, "python", "tmp"))).toBe(false);
    expect(existsSync(join(home, "python", "install.lock"))).toBe(false);
  });
});

/** The uv archive target of the machine the test runs on (Linux and macOS, x64 and arm64). */
function hostTarget(): keyof typeof UV_ARCHIVES {
  const cpu = process.arch === "arm64" ? "arm64" : "x64";
  return `${process.platform === "darwin" ? "darwin" : "linux"}-${cpu}`;
}
