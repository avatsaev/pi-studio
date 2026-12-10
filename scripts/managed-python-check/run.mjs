#!/usr/bin/env node
// Live check of the managed Python (swe/features/managed-python.md § Acceptance criteria, § TODO(verify)):
// real single-binary daemons in containers, never on a developer's own `PI_STUDIO_HOME`. The network is a
// proxy (`mitm.mjs`) that stands in for github.com, pypi.org and files.pythonhosted.org and can break them.
//
//   node scripts/managed-python-check/run.mjs [--case a,b] [--list] [--out results.json]
//
// See README.md for the flags, what each case proves and how to read the output.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  Box,
  docker,
  findBinary,
  loadSdk,
  makeCertificates,
  mib,
  openPacksClient,
  prerequisiteOf,
  proxyClear,
  proxyLog,
  proxyMode,
  pythonRequests,
  resetProxy,
  run,
  secs,
  sleep,
  startProxy,
  stopProxy,
  summarizeProxy,
  uvFigures,
  uvRequests,
  waitFor,
} from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const { values: flags } = parseArgs({
  options: {
    repo: { type: "string", default: path.resolve(here, "../..") },
    binary: { type: "string" },
    old: { type: "string", default: "0.0.143" },
    case: { type: "string" },
    list: { type: "boolean", default: false },
    out: { type: "string" },
    cache: { type: "string", default: path.join(tmpdir(), "mpcheck-cache") },
    "base-port": { type: "string", default: "6801" },
    keep: { type: "boolean", default: false },
  },
});
const repo = path.resolve(flags.repo);
const binary = flags.binary ? path.resolve(flags.binary) : findBinary(repo);
const oldBinary = findBinary(repo, flags.old);
const basePort = Number(flags["base-port"]);
const scratch = mkdtempSync(path.join(tmpdir(), "mpcheck-"));
const certDir = path.join(scratch, "certs");
const results = [];
const boxes = [];
const busyLoops = [];
let sdk;
let portCounter = 0;
const nextPort = () => basePort + portCounter++;

// ─── Bookkeeping ────────────────────────────────────────────────────────────────────────────────

/** Runs one case: `fn(ctx)` gets `ev` (an evidence line), `expect` (a recorded check) and `box`. */
async function runCase(name, title, fn) {
  const evidence = [];
  const failures = [];
  const started = Date.now();
  console.log(`\n=== ${name}: ${title}`);
  const ev = (line) => {
    evidence.push(line);
    console.log(`  · ${line}`);
  };
  const expect = (ok, text) => {
    ev(`${ok ? "PASS" : "FAIL"}: ${text}`);
    if (!ok) failures.push(text);
    return ok;
  };
  let error;
  try {
    await resetProxy();
    await fn({ ev, expect });
  } catch (err) {
    error = String(err.stack ?? err);
    ev(`ERROR: ${error.split("\n")[0]}`);
  } finally {
    for (const box of boxes.splice(0)) {
      try {
        await box.stopSampler();
      } catch {}
      if (!flags.keep) await box.remove();
    }
    for (const loop of busyLoops.splice(0)) loop.kill("SIGKILL");
  }
  results.push({
    name,
    title,
    pass: failures.length === 0 && !error,
    seconds: Math.round((Date.now() - started) / 1000),
    evidence,
    failures,
    error,
  });
}

async function newBox(name, opts = {}) {
  const dir = path.join(scratch, name);
  mkdirSync(dir, { recursive: true });
  const box = new Box({
    name: `mpcheck-${name}`,
    image: "mpcheck-debian",
    scratch: dir,
    certDir,
    binary,
    port: nextPort(),
    ...opts,
  });
  boxes.push(box);
  await box.start();
  return box;
}

async function client(box, name) {
  const c = await openPacksClient(sdk, { port: box.port, name });
  box.clients ??= [];
  box.clients.push(c);
  return c;
}

/**
 * Starts the daemon and waits until its start-up sync (the core packs) is over, so that a case's own request is
 * the only pass in flight.
 */
async function up(box) {
  await box.daemonStart();
  let quiet = 0;
  await waitFor(
    "the start-up sync ends",
    async () => {
      const list = await box.cliJson(["extensions", "list"]);
      quiet = list.syncInProgress ? 0 : quiet + 1;
      return quiet >= 3;
    },
    { timeoutMs: 180_000, intervalMs: 700 },
  );
}

/** The `science` prerequisite a CLI `extensions list` shows (works with no network and no published port). */
async function cliPrerequisite(box) {
  return prerequisiteOf(await box.cliJson(["extensions", "list"]));
}

const SCIENCE = { daemon: { extensions: { packs: ["science"] } } };
const flat = (p) =>
  p ? `${p.state}${p.step ? `/${p.step}` : ""}${p.reason ? `:${p.reason}` : ""}` : "none";

/** Distinct (state, step, reason) a client's polling saw, with offsets from `t0` in seconds. */
function startTrace(c, t0, intervalMs = 150) {
  const seen = [];
  const state = { stop: false };
  const loop = (async () => {
    while (!state.stop) {
      try {
        const p = await c.prerequisite();
        const key = flat(p);
        if (seen.at(-1)?.key !== key) seen.push({ key, at: (Date.now() - t0) / 1000 });
      } catch {}
      await sleep(intervalMs);
    }
  })();
  return {
    seen,
    stop: async () => {
      state.stop = true;
      await loop;
    },
  };
}
const traceText = (seen) => seen.map((s) => `${s.key}@${s.at.toFixed(1)}s`).join(" → ");

const now = () => Date.now() / 1000;

/** Names that mean "something was compiled". */
const COMPILERS =
  /^(cc|gcc|g\+\+|c\+\+|clang|ld|as|make|cmake|ninja|meson|cargo|rustc|maturin|cc1|cc1plus|collect2)$/;

// ─── Cases ──────────────────────────────────────────────────────────────────────────────────────

const cases = {};
const define = (name, title, fn) => (cases[name] = { title, fn });

define(
  "debian",
  "Debian 12 without Python: select Science, install, restart, deselect, toggle",
  async ({ ev, expect }) => {
    const box = await newBox("debian");
    expect(
      (await box.out("command -v python3; command -v python; true")) === "",
      "the image has no python3 and no python",
    );
    await box.startSampler();
    await up(box);
    const a = await client(box, "debian-a");
    const b = await client(box, "debian-b");
    const t0 = Date.now();
    const sampleFrom = now();
    const trace = startTrace(b, t0);
    const response = await a.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 });
    const installMs = Date.now() - t0;
    await sleep(1500);
    await trace.stop();
    const p = prerequisiteOf(response);
    expect(
      p?.state === "ready",
      `the sync's answer: ${flat(p)} (${p?.pythonVersion}, set ${p?.setId})`,
    );
    ev(
      `the sync request took ${secs(installMs)} (it includes the packages step: git clone of pi-molagent)`,
    );
    ev(`second client's view: ${traceText(trace.seen)}`);
    const steps = trace.seen.map((s) => s.key);
    for (const step of ["installing/tool", "installing/python", "installing/packages", "ready"]) {
      expect(steps.includes(step), `the second client saw ${step}`);
    }
    const prereqBroadcasts = b.broadcasts.filter((e) => e.reason === "prerequisite").length;
    ev(`broadcasts the second client got: ${b.broadcasts.map((e) => e.reason).join(", ")}`);
    expect(
      prereqBroadcasts >= 3 && prereqBroadcasts <= 5,
      `${prereqBroadcasts} prerequisite broadcasts (limit: five per attempt)`,
    );
    expect(
      response.report?.prerequisites?.[0]?.state === "ready",
      "the sync report names the prerequisite",
    );

    const py = "/work/psh/python/current/bin/python";
    const imp = await box.exec([
      py,
      "-c",
      "import numpy, pandas, matplotlib; print(numpy.__version__, pandas.__version__, matplotlib.__version__)",
    ]);
    expect(imp.code === 0, `import numpy, pandas, matplotlib exits 0: ${imp.stdout.trim()}`);

    const tree = await box.pythonTree();
    ev(
      `on disk: ${tree.files} files, ${mib(tree.bytes)} (interpreters ${mib(tree.interpreterBytes)}); current → ${tree.current}; envs ${tree.envs}; uv ${tree.uv}; tmp [${tree.tmp}]`,
    );
    expect(tree.tmp.length === 0, "python/tmp is gone after the install");
    expect(
      tree.state?.sets && Object.values(tree.state.sets)[0]?.attempts === 1,
      `state.json: one attempt (${JSON.stringify(tree.state)})`,
    );
    ev(
      `hard links: ${await box.out(`stat -c '%h' $(find /work/psh/python/envs -name '_multiarray_umath*.so' | head -1)`)} (1 = copies, survives the cache's removal)`,
    );

    const s = box.samples(sampleFrom);
    const uv = uvFigures(s);
    ev(
      `uv: ${uv.uvProcesses.length} uv process(es), peak VmHWM ${mib(uv.peakHwmKb * 1024)}, peak threads ${uv.peakThreads}, ${uv.distinctProcesses} processes in all (max ${uv.maxConcurrentProcesses} at once), niceness seen ${uv.nice}`,
    );
    ev(
      `uv children: ${uv.children.map((c) => `${c.comm}(nice ${c.nice})`).join(", ") || "none seen"}`,
    );
    expect(
      uv.nice.length === 1 && uv.nice[0] === 19,
      "every uv process and child sampled ran at niceness 19",
    );
    expect(uv.maxConcurrentUv === 1, `at most one uv process at a time (${uv.maxConcurrentUv})`);
    const compilers = s.created.filter((c) => COMPILERS.test(c.comm));
    expect(
      compilers.length === 0,
      `no compiler ran (${compilers.map((c) => c.comm).join(",") || "none"})`,
    );
    const peakTmp = Math.max(0, ...s.du.map((d) => d.tmpDirKb));
    const firstTmp = s.du[0]?.tmpDirKb ?? 0;
    ev(
      `container /tmp: ${firstTmp} kB before, ${peakTmp} kB peak; python/tmp peak ${Math.max(0, ...s.du.map((d) => d.tmpKb))} kB; python/ peak ${Math.max(0, ...s.du.map((d) => d.pythonKb))} kB`,
    );
    expect(
      peakTmp - firstTmp < 1024,
      "uv wrote nothing to the container's /tmp (TMPDIR is inside python/)",
    );
    const cg = s.cg.at(-1);
    ev(`cgroup memory.peak (whole container, page cache included): ${cg ? mib(cg.peak) : "n/a"}`);

    const log = await proxyLog();
    const served = summarizeProxy(pythonRequests(log));
    const bytes = Object.fromEntries(
      Object.entries(served).map(([k, v]) => [k, `${v.requests} req, ${mib(v.bytes)}`]),
    );
    const total = Object.values(served).reduce((n, v) => n + v.bytes, 0);
    ev(
      `downloaded (proxy, as sent: index pages gzipped): ${JSON.stringify(bytes)}; total ${mib(total)}`,
    );
    expect(uvRequests(log).length === 1, "one request for the uv archive");

    // Matplotlib's first import builds the font cache in the home folder.
    const mpl = `import time; t=time.time(); import matplotlib.pyplot; print(round(time.time()-t,2))`;
    const cold = await box.exec([py, "-c", mpl]);
    const warm = await box.exec([py, "-c", mpl]);
    ev(
      `import matplotlib.pyplot: first ${cold.stdout.trim()} s, second ${warm.stdout.trim()} s; font cache ${await box.out("du -sk /work/home/.cache/matplotlib 2>/dev/null | cut -f1")} kB`,
    );

    // A restart: the environment is ready; nothing starts.
    const before = (await proxyLog()).length;
    const restartAt = now();
    await box.restart();
    await sleep(8000);
    const c = await client(box, "debian-c");
    const p2 = await c.prerequisite();
    expect(p2?.state === "ready", `after a restart: ${flat(p2)}`);
    const after = box.samples(restartAt);
    const launched = after.created.filter(
      (x) => /^(uv|python.*)$/.test(x.comm) || /python\/(uv|current)/.test(x.cmd),
    );
    expect(
      launched.length === 0,
      `no uv or python process started after the restart (${launched.map((x) => x.comm).join(",") || "none"})`,
    );
    const newPyRequests = pythonRequests((await proxyLog()).slice(before)).length;
    expect(newPyRequests === 0, `no download after the restart (${newPyRequests} requests)`);
    ev(
      `new processes in the 8 s after the restart: ${[...new Set(after.created.map((x) => x.comm))].join(", ")}`,
    );

    // Every Pi process has PI_STUDIO_PYTHON.
    await box.cli(["agent", "run", "--no-wait", "--cwd", "/work", "say hi"]);
    await sleep(3000);
    const envs = await box.out(
      `for d in /proc/[0-9]*; do c=$(tr '\\0' ' ' < $d/cmdline 2>/dev/null); case "$c" in *__pi*) echo "$(tr '\\0' '\\n' < $d/environ | grep '^PI_STUDIO_PYTHON=')";; esac; done`,
    );
    expect(
      envs.includes(`PI_STUDIO_PYTHON=${py}`),
      `a Pi process has PI_STUDIO_PYTHON (${envs.split("\n")[0]})`,
    );

    // Deselect: python/ is gone in the same pass.
    const off = await c.pi.setExtensionPacks([], { timeoutMs: 120_000 });
    expect(
      !(await box.pythonTree()).exists,
      `deselecting Science removes python/ (prerequisite in the answer: ${flat(prerequisiteOf(off))})`,
    );

    // Toggling: select again straight away.
    const t1 = Date.now();
    const again = await c.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 });
    const pa = prerequisiteOf(again);
    ev(
      `select again ${secs(Date.now() - t1)} after deselecting: ${flat(pa)}${pa?.message ? ` — ${pa.message}` : ""}${pa?.retryAt ? `; retryAt ${pa.retryAt}` : ""}`,
    );
    const log2 = await proxyLog();
    expect(
      uvRequests(log2).length === 1,
      `still one request for uv after the toggle (${uvRequests(log2).length})`,
    );
    await c.pi.setExtensionPacks([], { timeoutMs: 120_000 });
    await c.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 });
    await c.pi.setExtensionPacks([], { timeoutMs: 120_000 });
    expect(uvRequests(await proxyLog()).length === 1, "two more toggles: still one uv request");
  },
);

define(
  "host-python",
  "Debian 12 whose python3 has numpy, pandas, Matplotlib: the host path",
  async ({ ev, expect }) => {
    const box = await newBox("host-python", { image: "mpcheck-pydata" });
    await box.startSampler();
    await up(box);
    const c = await client(box, "host-a");
    const from = now();
    const response = await c.pi.setExtensionPacks(["science"], { timeoutMs: 300_000 });
    const p = prerequisiteOf(response);
    expect(p?.state === "host", `the prerequisite: ${flat(p)} ${p?.path ?? ""}`);
    expect(!(await box.pythonTree()).exists, "$PI_STUDIO_HOME/python/ does not exist");
    expect(pythonRequests(await proxyLog()).length === 0, "nothing was downloaded");
    const s = box.samples(from);
    expect(uvFigures(s).uvProcesses.length === 0, "no uv process");
    const probes = s.created.filter((x) => x.comm.startsWith("python3"));
    ev(
      `probe processes: ${probes.map((x) => `${x.comm} ${x.cmd.slice(0, 80)}`).join(" | ") || "none"}`,
    );
    await box.restart();
    await sleep(4000);
    const c2 = await client(box, "host-b");
    expect(flat(await c2.prerequisite()) === "host", "after a restart: host");
    expect(!(await box.pythonTree()).exists, "python/ still does not exist");
  },
);

define(
  "centos7",
  "CentOS 7 (glibc 2.17): the binary runs, the managed Python is refused",
  async ({ ev, expect }) => {
    const box = await newBox("centos7", { image: "centos:7" });
    ev(`glibc: ${await box.out("getconf GNU_LIBC_VERSION")}`);
    const version = await box.out(`${box.bin} --version`);
    expect(/^\d+\.\d+\.\d+$/.test(version), `the binary runs on glibc 2.17: --version ${version}`);
    await up(box);
    const c = await client(box, "centos-a");
    const response = await c.pi.setExtensionPacks(["science"], { timeoutMs: 300_000 });
    const p = prerequisiteOf(response);
    expect(
      p?.state === "failed" && p.reason === "unsupported_platform",
      `the prerequisite: ${flat(p)}`,
    );
    ev(`message: ${p?.message}`);
    ev(`command: ${p?.command}`);
    expect(pythonRequests(await proxyLog()).length === 0, "no download attempted");
    expect(!(await box.pythonTree()).exists, "no python/ folder was created");
    await box.restart();
    await sleep(3000);
    const p2 = await (await client(box, "centos-b")).prerequisite();
    expect(flat(p2) === "failed:unsupported_platform", `after a restart: ${flat(p2)}`);
    expect(!(await box.pythonTree()).exists, "still no python/ folder");
  },
);

define(
  "offline",
  "no network (--network none): offline, the report's outcome, ten restarts, the off switch",
  async ({ ev, expect }) => {
    const box = await newBox("offline", { docker: ["--network", "none"], faked: false });
    await box.startSampler();
    await up(box);
    const t0 = Date.now();
    const from = now();
    const response = await box.cliJson(["extensions", "select", "science"], { timeoutMs: 900_000 });
    const took = Date.now() - t0;
    const p = prerequisiteOf(response);
    ev(`select science took ${secs(took)}: ${flat(p)} — ${(p?.message ?? "").split("\n")[0]}`);
    expect(p?.state === "failed" && p.reason === "offline", `offline (${flat(p)})`);
    ev(`command: ${p?.command}; retryAt ${p?.retryAt}`);
    const packages = response.packs.find((x) => x.id === "science").packages.map((x) => x.status);
    ev(
      `the pack's packages: ${packages}; report outcome ${response.report?.outcome} (${response.report?.failures?.length} failures)`,
    );
    const outcomeOn = response.report?.outcome;
    const tree = await box.pythonTree();
    ev(
      `python/ after the failure: ${JSON.stringify({ envs: tree.envs, tmp: tree.tmp, uv: tree.uv, files: tree.files })}`,
    );
    expect(
      tree.tmp.length === 0 && tree.envs.length === 0,
      "the partial attempt is cleaned (no envs, no tmp)",
    );
    expect(Object.values(tree.state.sets)[0].attempts === 1, "state.json: one attempt");
    for (let i = 1; i <= 10; i++) {
      await box.restart();
      await sleep(1200);
    }
    await sleep(4000);
    const tAfter = Date.now();
    const p10 = await waitFor(
      "the prerequisite shows a state after the last restart",
      () => cliPrerequisite(box),
      { timeoutMs: 180_000, intervalMs: 1000 },
    ).catch(() => null);
    ev(
      `the row showed no prerequisite for ${secs(Date.now() - tAfter)} after the settle (the pass is still in its packages step, which has no network either)`,
    );
    const tree10 = await box.pythonTree();
    expect(
      Object.values(tree10.state.sets)[0].attempts === 1,
      `after ten restarts: still ${Object.values(tree10.state.sets)[0].attempts} attempt; state ${flat(p10)}`,
    );
    const uvStarts = uvFigures(box.samples(from)).uvProcesses.length;
    expect(
      uvStarts === 1 || uvStarts === 0,
      `uv processes started during the whole case: ${uvStarts}`,
    );
    ev(
      `uv was started ${uvStarts} time(s) (the first attempt downloads uv itself, so uv may never have run)`,
    );

    // The same pass with the off switch: the report's outcome must be the same.
    const off = await newBox("offline-off", {
      docker: ["--network", "none"],
      faked: false,
      env: { PI_STUDIO_MANAGED_PYTHON: "false" },
    });
    await up(off);
    const offResponse = await off.cliJson(["extensions", "select", "science"], {
      timeoutMs: 600_000,
    });
    const po = prerequisiteOf(offResponse);
    expect(
      po?.state === "off",
      `with PI_STUDIO_MANAGED_PYTHON=false: ${flat(po)} — ${po?.message ?? ""}`,
    );
    expect(
      offResponse.report?.outcome === outcomeOn,
      `the report's outcome is the same with and without Python (${outcomeOn} / ${offResponse.report?.outcome})`,
    );
    expect(!(await off.pythonTree()).exists, "off: no python/ folder");
  },
);

define(
  "recover",
  "a network that comes back: Try again succeeds; restarts in between start no second download",
  async ({ ev, expect }) => {
    const box = await newBox("recover");
    await up(box);
    await docker(["network", "disconnect", "bridge", box.name]);
    ev("container disconnected from the network");
    const t0 = Date.now();
    const response = await box.cliJson(["extensions", "select", "science"], { timeoutMs: 900_000 });
    const p = prerequisiteOf(response);
    ev(
      `offline pass took ${secs(Date.now() - t0)}: ${flat(p)} — ${(p?.message ?? "").split("\n")[0]}`,
    );
    expect(flat(p) === "failed:offline", "offline");
    for (let i = 0; i < 10; i++) {
      await box.restart();
      await sleep(800);
    }
    await docker(["network", "connect", "bridge", box.name]);
    const state = (await box.pythonTree()).state;
    ev(
      `after ten restarts: attempts ${Object.values(state.sets)[0].attempts}; proxy saw ${(await proxyLog()).length} requests`,
    );
    expect(Object.values(state.sets)[0].attempts === 1, "one attempt after ten restarts");
    expect(uvRequests(await proxyLog()).length === 0, "no request for uv in all that time");
    ev("network back; waiting out the 60 s floor of a manual attempt");
    await sleep(65_000);
    const tryAgain = await box.cliJson(["extensions", "sync"], { timeoutMs: 900_000 });
    const p2 = prerequisiteOf(tryAgain);
    expect(p2?.state === "ready", `Try again (a manual sync) with the network back: ${flat(p2)}`);
    expect(uvRequests(await proxyLog()).length === 1, "exactly one request for uv in all");
  },
);

define(
  "http-faults",
  "the daemon's own download of uv: 404, 503 and a garbage body",
  async ({ ev, expect }) => {
    for (const [label, mode, expected] of [
      ["uv answers 404", { uv: "404" }, "?"],
      ["every request answers 503", { offline: true }, "offline"],
      ["uv serves a body that is not an archive", { uv: "garbage" }, "checksum_mismatch"],
    ]) {
      await resetProxy();
      await proxyMode(mode);
      const box = await newBox(`http-${label.split(" ")[0]}-${mode.uv ?? "503"}`);
      await up(box);
      const response = await box.cliJson(["extensions", "select", "science"], {
        timeoutMs: 600_000,
      });
      const p = prerequisiteOf(response);
      ev(`${label}: ${flat(p)} — ${(p?.message ?? "").split("\n")[0]}`);
      if (expected !== "?") expect(p?.reason === expected, `${label} → ${expected}`);
      const requests = uvRequests(await proxyLog()).length;
      for (let i = 0; i < 3; i++) {
        await box.restart();
        await sleep(800);
      }
      await sleep(3000);
      expect(
        uvRequests(await proxyLog()).length === requests,
        `${label}: ${requests} uv request(s), none more after three restarts`,
      );
      await box.remove();
    }
  },
);

define(
  "bad-hash",
  "a uv archive whose hash differs: nothing unpacked or run, no automatic retry",
  async ({ ev, expect }) => {
    await proxyMode({ uv: "corrupt" });
    const box = await newBox("bad-hash");
    await box.startSampler();
    await up(box);
    const from = now();
    const response = await box.cliJson(["extensions", "select", "science"], { timeoutMs: 600_000 });
    const p = prerequisiteOf(response);
    ev(
      `${flat(p)} — ${(p?.message ?? "").split("\n")[0]}; command ${p?.command}; retryAt ${p?.retryAt}`,
    );
    expect(p?.reason === "checksum_mismatch", "checksum_mismatch");
    expect(!p?.retryAt, "no automatic retry is scheduled");
    const tree = await box.pythonTree();
    ev(`python/: uv [${tree.uv}] envs [${tree.envs}] tmp [${tree.tmp}] files ${tree.files}`);
    expect(
      tree.uv.length === 0 && tree.envs.length === 0 && tree.tmp.length === 0,
      "nothing unpacked, nothing left in tmp",
    );
    expect(uvFigures(box.samples(from)).uvProcesses.length === 0, "no uv process ever ran");
    expect(uvRequests(await proxyLog()).length === 1, "one request for the archive");
    for (let i = 0; i < 3; i++) {
      await box.restart();
      await sleep(1000);
    }
    await sleep(3000);
    expect(uvRequests(await proxyLog()).length === 1, "no second download after three restarts");
    expect(
      flat(await cliPrerequisite(box)) === "failed:checksum_mismatch",
      "the failure is still shown",
    );
    // Try again with the real archive.
    await proxyMode({ uv: "pass" });
    ev("waiting out the 60 s floor of a manual attempt");
    await sleep(65_000);
    const again = prerequisiteOf(await box.cliJson(["extensions", "sync"], { timeoutMs: 900_000 }));
    expect(again?.state === "ready", `Try again with the genuine archive: ${flat(again)}`);
  },
);

define(
  "missing-wheel",
  "a package with no wheel for this host: install_failed at once, nothing compiled",
  async ({ ev, expect }) => {
    await proxyMode({ dropWheels: ["numpy"] });
    const box = await newBox("missing-wheel");
    await box.startSampler();
    await up(box);
    const from = now();
    const t0 = Date.now();
    const response = await box.cliJson(["extensions", "select", "science"], { timeoutMs: 600_000 });
    const p = prerequisiteOf(response);
    ev(`took ${secs(Date.now() - t0)}: ${flat(p)}`);
    ev(`message: ${(p?.message ?? "").slice(-700)}`);
    ev(`command: ${p?.command}; retryAt ${p?.retryAt}`);
    expect(p?.reason === "install_failed", "install_failed");
    expect(!p?.retryAt, "no automatic retry");
    const s = box.samples(from);
    const compilers = s.created.filter(
      (c) => COMPILERS.test(c.comm) || /setup\.py|meson|cmake|pip wheel/.test(c.cmd),
    );
    expect(
      compilers.length === 0,
      `no compiler or build process (${compilers.map((c) => c.comm).join(",") || "none"})`,
    );
    ev(`uv ran ${uvFigures(s).uvProcesses.length} time(s)`);
    const tree = await box.pythonTree();
    expect(
      tree.envs.length === 0 && tree.tmp.length === 0,
      `partial environment and tmp removed (envs [${tree.envs}], tmp [${tree.tmp}])`,
    );
    for (let i = 0; i < 3; i++) {
      await box.restart();
      await sleep(1000);
    }
    await sleep(3000);
    expect(
      uvFigures(box.samples(from)).uvProcesses.filter((u) => u.comm === "uv").length ===
        uvFigures(s).uvProcesses.length,
      "no uv after three restarts",
    );
    expect(
      flat(await cliPrerequisite(box)) === "failed:install_failed",
      "the failure is still shown",
    );
  },
);

define(
  "probe-sleeps",
  "a python3 that sleeps 30 s: probe_failed after 10 s, no download",
  async ({ ev, expect }) => {
    const box = await newBox("probe-sleeps", {
      env: { PATH: "/work/fake:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" },
    });
    mkdirSync(path.join(box.work, "fake"), { recursive: true });
    writeFileSync(path.join(box.work, "fake/python3"), "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
    await box.startSampler();
    await up(box);
    const t0 = Date.now();
    const response = await box.cliJson(["extensions", "select", "science"], { timeoutMs: 300_000 });
    const took = Date.now() - t0;
    const p = prerequisiteOf(response);
    ev(
      `the sync answered after ${secs(took)} (it includes the packages step): ${flat(p)} — ${p?.message}`,
    );
    expect(p?.reason === "probe_failed", "probe_failed");
    expect(pythonRequests(await proxyLog()).length === 0, "no download");
    expect(!(await box.pythonTree()).exists, "no python/ folder");
    await sleep(1000);
    const left = await box.out(
      "for d in /proc/[0-9]*; do c=$(tr '\\0' ' ' < $d/cmdline 2>/dev/null); case \"$c\" in *fake/python3*|'sleep 30'*) echo \"$c\";; esac; done",
    );
    ev(`probe/sleep processes still alive after the answer: ${left || "none"}`);
    await box.restart();
    await sleep(14_000);
    const p2 = await cliPrerequisite(box);
    ev(`after a restart (the probe runs again): ${flat(p2)}`);
    expect(pythonRequests(await proxyLog()).length === 0, "still no download");
  },
);

define(
  "off-switch",
  "PI_STUDIO_MANAGED_PYTHON=false on a host with no Python",
  async ({ expect }) => {
    const box = await newBox("off-switch", { env: { PI_STUDIO_MANAGED_PYTHON: "false" } });
    await up(box);
    const c = await client(box, "off-a");
    const p = prerequisiteOf(await c.pi.setExtensionPacks(["science"], { timeoutMs: 300_000 }));
    expect(p?.state === "off", `the prerequisite: ${flat(p)}`);
    expect(pythonRequests(await proxyLog()).length === 0, "nothing downloaded");
    expect(!(await box.pythonTree()).exists, "no python/ folder");
  },
);

define(
  "busy-start",
  "a daemon start on a busy host: host_busy, no download; Try again installs",
  async ({ ev, expect }) => {
    const box = await newBox("busy-start", { docker: ["--cpuset-cpus", "0,1"] });
    box.writeConfig(SCIENCE);
    ev(`host load before: ${readFileSync("/proc/loadavg", "utf8").trim()}`);
    for (let i = 0; i < 8; i++)
      busyLoops.push(
        spawn("nice", ["-n", "19", "sh", "-c", "while :; do :; done"], { stdio: "ignore" }),
      );
    await waitFor(
      "the 1-minute load average is above 2.5",
      () => Number(readFileSync("/proc/loadavg", "utf8").split(" ")[0]) > 2.5,
      { timeoutMs: 300_000, intervalMs: 2000 },
    );
    ev(
      `host load now: ${readFileSync("/proc/loadavg", "utf8").trim()}; the container is limited to 2 CPUs by cpuset`,
    );
    await box.startSampler();
    await box.daemonStart();
    await waitFor(
      "the first pass ends",
      async () => (await cliPrerequisite(box))?.state !== "installing",
      { timeoutMs: 120_000 },
    );
    await sleep(3000);
    const p = await cliPrerequisite(box);
    ev(`at start: ${flat(p)} — ${p?.message}`);
    expect(p?.reason === "host_busy", "host_busy");
    expect(pythonRequests(await proxyLog()).length === 0, "no download while the host is busy");
    const tree = await box.pythonTree();
    ev(`python/ : ${tree.exists ? JSON.stringify(tree.state) : "absent"}`);
    for (const loop of busyLoops.splice(0)) loop.kill("SIGKILL");
    ev("busy loops stopped; Try again (manual) does not wait for the load");
    const again = prerequisiteOf(await box.cliJson(["extensions", "sync"], { timeoutMs: 900_000 }));
    expect(again?.state === "ready", `Try again: ${flat(again)}`);
  },
);

define(
  "limited",
  "1 CPU, 1 GiB: the install under limits; the daemon stays responsive",
  async ({ ev, expect }) => {
    const box = await newBox("limited", {
      docker: [
        "--cpus",
        "1",
        "--cpuset-cpus",
        "0",
        "--memory",
        "1g",
        "--memory-swap",
        "1g",
        "--pids-limit",
        "512",
      ],
    });
    await box.startSampler();
    await up(box);
    const a = await client(box, "limited-a");
    const from = now();
    const t0 = Date.now();
    const install = a.pi.setExtensionPacks(["science"], { timeoutMs: 1_800_000 });
    // Is the daemon answering while uv runs? A list request every 500 ms, with its latency.
    const latencies = [];
    const b = await client(box, "limited-b");
    const state = { done: false };
    install.finally(() => {
      state.done = true;
    });
    while (!state.done) {
      const t = Date.now();
      try {
        await b.pi.listExtensionPacks();
        latencies.push(Date.now() - t);
      } catch {}
      await sleep(500);
    }
    const p = prerequisiteOf(await install);
    const took = Date.now() - t0;
    expect(p?.state === "ready", `ready (${flat(p)}) after ${secs(took)}`);
    const sorted = latencies.toSorted((x, y) => x - y);
    ev(
      `list latency during the install: ${latencies.length} requests, median ${sorted[Math.floor(sorted.length / 2)]} ms, max ${sorted.at(-1)} ms`,
    );
    const s = box.samples(from);
    const uv = uvFigures(s);
    ev(
      `uv: peak VmHWM ${mib(uv.peakHwmKb * 1024)}, peak threads ${uv.peakThreads}, ${uv.distinctProcesses} processes (max ${uv.maxConcurrentProcesses} at once), nice ${uv.nice}`,
    );
    ev(
      `cgroup memory.peak ${mib(s.cg.at(-1)?.peak ?? 0)} of 1024 MiB; oom events: ${await box.out("grep oom_kill /sys/fs/cgroup/memory.events")}`,
    );
    ev(`cpu: nproc ${await box.out("nproc")}`);
    const tree = await box.pythonTree();
    ev(`${tree.files} files, ${mib(tree.bytes)}`);
    expect(
      (
        await box.exec([
          "/work/psh/python/current/bin/python",
          "-c",
          "import numpy, pandas, matplotlib",
        ])
      ).code === 0,
      "the imports work",
    );
  },
);

define(
  "list-burst",
  "20 list requests during an install: no process but uv started",
  async ({ ev, expect }) => {
    await proxyMode({ filesKbps: 3000 });
    const box = await newBox("list-burst");
    await box.startSampler();
    await up(box);
    const a = await client(box, "burst-a");
    const b = await client(box, "burst-b");
    const install = a.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 });
    await waitFor("the packages step", async () => (await b.prerequisite())?.step === "packages", {
      timeoutMs: 300_000,
      intervalMs: 200,
    });
    await sleep(1000);
    const from = now();
    const latencies = [];
    await Promise.all(
      Array.from({ length: 20 }, async (_, i) => {
        const t = Date.now();
        await (i % 2 ? a : b).pi.listExtensionPacks();
        latencies.push(Date.now() - t);
      }),
    );
    const until = now();
    ev(
      `20 list requests in ${secs(Math.max(...latencies))} at most; latencies ${latencies.toSorted((x, y) => x - y).join(", ")} ms`,
    );
    const during = box.samples(from).created.filter((x) => x.t <= until);
    ev(
      `processes started during the burst: ${during.map((x) => `${x.comm}[${x.cmd.slice(0, 60)}]`).join(", ") || "none"}`,
    );
    expect(during.length === 0, "no process of any kind started by the 20 requests");
    const p = prerequisiteOf(await install);
    const readyAt = now();
    ev(`the install: ${flat(p)}, ${secs((readyAt - from) * 1000)} after the burst began`);
    const whole = box.samples(from).created.filter((x) => x.t <= readyAt);
    ev(
      `every process started between the burst and the answer: ${whole.map((x) => `${(x.t - from).toFixed(1)}s ${x.comm}[${x.cmd.slice(0, 70)}]`).join(" | ") || "none"}`,
    );
    expect(
      whole.every((x) => /^(uv|python.*)$/.test(x.comm) || /uv/.test(x.cmd)),
      "only uv and its interpreter started during the install",
    );
    expect(
      !whole.some((x) => /__pi|--mode rpc/.test(x.cmd)),
      "no sessionless Pi process during the install",
    );
    await sleep(3000);
    const afterwards = box.samples(readyAt).created.filter((x) => /__pi|--mode rpc/.test(x.cmd));
    ev(
      `Pi processes started in the 3 s after the answer (the pass's own \`sync\` broadcast drops the catalogue): ${afterwards.map((x) => x.cmd.slice(0, 80)).join(" | ") || "none"}`,
    );
  },
);

define(
  "sigkill",
  "SIGKILL during the packages step: installing from the lock (uv alive) or interrupted; never two uv",
  async ({ ev, expect }) => {
    for (const variant of ["uv-alive", "uv-killed"]) {
      await resetProxy();
      await proxyMode({ filesKbps: 2500 });
      const box = await newBox(`sigkill-${variant}`);
      await box.startSampler();
      await up(box);
      const a = await client(box, `sig-${variant}`);
      a.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 }).catch(() => {});
      await waitFor(
        "the packages step",
        async () => (await a.prerequisite())?.step === "packages",
        { timeoutMs: 300_000, intervalMs: 200 },
      );
      await sleep(2000);
      const uvPids = box
        .samples(0)
        .uv.filter((u) => u.comm === "uv")
        .map((u) => u.pid);
      const daemonPid = await box.kill9();
      a.close();
      ev(
        `${variant}: daemon ${daemonPid} killed (SIGKILL) in the packages step; uv pids seen ${[...new Set(uvPids)]}`,
      );
      const lock = (await box.pythonTree()).lock;
      ev(`install.lock after the kill: ${lock}`);
      const alive = await box.out(
        `for p in ${[...new Set(uvPids)].join(" ")}; do test -d /proc/$p && echo $p; done`,
      );
      ev(`uv alive after the kill: ${alive || "no"}`);
      if (variant === "uv-killed") {
        await box.sh(`kill -9 ${[...new Set(uvPids)].join(" ")} 2>/dev/null`);
        await sleep(500);
      }
      await proxyMode({ filesKbps: null });
      await box.daemonStart();
      const c = await client(box, `sig2-${variant}`);
      await sleep(3000);
      const p = await c.prerequisite();
      ev(`${variant}: the next daemon reports ${flat(p)} ${p?.message ?? ""}`);
      if (variant === "uv-alive") expect(p?.state === "installing", "installing, from the lock");
      else expect(flat(p) === "failed:interrupted", "interrupted");
      // Wait for any uv to end, then see what a later pass reads.
      await waitFor(
        "no uv is alive",
        async () =>
          (await box.out(
            'for d in /proc/[0-9]*; do read -r s < $d/comm 2>/dev/null; [ "$s" = uv ] && echo y; done',
          )) === "",
        { timeoutMs: 300_000, intervalMs: 1000 },
      );
      await sleep(2000);
      const afterEnd = await c.prerequisite();
      ev(`${variant}: once uv is gone, the list says ${flat(afterEnd)} ${afterEnd?.message ?? ""}`);
      const uv = uvFigures(box.samples(0));
      expect(
        uv.maxConcurrentUv <= 1,
        `never two uv processes at once (max ${uv.maxConcurrentUv}, ${uv.uvProcesses.length} uv process(es) in all)`,
      );
      ev(`${variant}: state.json ${JSON.stringify((await box.pythonTree()).state)}`);
      // A manual Try again rebuilds.
      ev("waiting out the 60 s floor of a manual attempt");
      await sleep(65_000);
      const again = prerequisiteOf(await c.pi.syncExtensionPacks({ timeoutMs: 900_000 }));
      ev(`${variant}: Try again: ${flat(again)}`);
      await box.remove();
    }
  },
);

define(
  "existing-science",
  "an existing Science install updated to this daemon: the first start installs, no action",
  async ({ ev, expect }) => {
    const box = await newBox("existing", { binary: oldBinary });
    box.writeConfig(SCIENCE);
    await box.daemonStart();
    ev(`old daemon ${await box.out(`${box.bin} --version`)}`);
    await waitFor(
      "pi-molagent installed by the old daemon",
      async () => {
        const list = await box.cliJson(["extensions", "list"]);
        return list.packs
          .find((x) => x.id === "science")
          ?.packages.every((x) => x.status === "installed");
      },
      { timeoutMs: 300_000, intervalMs: 2000 },
    );
    const oldList = await box.cliJson(["extensions", "list"]);
    expect(prerequisiteOf(oldList) === null, "the old daemon's list has no prerequisites member");
    expect(!(await box.pythonTree()).exists, "no python/ yet");
    await box.daemonStop();
    ev(
      "pi-molagent is installed; the old daemon stopped. Starting this build on the same home, with no other action.",
    );
    const newBoxRef = new Box({ ...box.o, name: `${box.name}-new`, binary, port: box.port });
    boxes.push(newBoxRef);
    await box.remove();
    await newBoxRef.start();
    await newBoxRef.startSampler();
    await proxyClear();
    const t0 = Date.now();
    await newBoxRef.daemonStart();
    const p = await waitFor(
      "ready",
      async () => {
        const x = await cliPrerequisite(newBoxRef);
        return x && x.state !== "installing" ? x : null;
      },
      { timeoutMs: 900_000, intervalMs: 500 },
    );
    ev(`first start of the new build: ${flat(p)} ${secs(Date.now() - t0)} after the start`);
    expect(p.state === "ready", "ready after the first start, with no action by the user");
    expect(uvRequests(await proxyLog()).length === 1, "one uv download");
    const imp = await newBoxRef.exec([
      "/work/psh/python/current/bin/python",
      "-c",
      "import numpy, pandas, matplotlib",
    ]);
    expect(imp.code === 0, "imports work");
    // pi-molagent's side: what resolves `python`?
    const repoDir = "/work/home/.pi/agent/git/github.com/avatsaev/pi-molagent";
    const grep = await newBoxRef.out(
      `grep -rn "PI_STUDIO_PYTHON" ${repoDir} --include=*.sh --include=*.ts --include=*.md -l 2>/dev/null | head`,
    );
    ev(
      `pi-molagent's main branch mentions PI_STUDIO_PYTHON in: ${grep || "no file (an older pack ignores the variable, as the spec says)"}`,
    );
    const resolve = await newBoxRef.out(`ls ${repoDir}/lib/resolve_binary.sh 2>/dev/null`);
    if (resolve) {
      const r = await newBoxRef.sh(
        `PI_STUDIO_PYTHON=/work/psh/python/current/bin/python bash -c '. ${resolve}; resolve_binary python 2>&1 || true' | head -3`,
      );
      ev(`resolve_binary.sh python → ${r.stdout.trim().slice(0, 200)}`);
    }
  },
);

define(
  "pinned-set-change",
  "a changed pinned set: built beside the old, current switches after the import check",
  async ({ ev, expect }) => {
    const box = await newBox("pinned");
    await up(box);
    const c = await client(box, "pin-a");
    const first = prerequisiteOf(await c.pi.setExtensionPacks(["science"], { timeoutMs: 900_000 }));
    expect(first?.state === "ready", `first set ready: ${first?.setId}`);
    c.close();
    await box.daemonStop();
    // A second release of the daemon whose lock also pins `six`.
    const meta = await (await fetch("https://pypi.org/pypi/six/1.17.0/json")).json();
    const wheel = meta.urls.find((u) => u.filename.endsWith(".whl"));
    const lock = readFileSync(path.join(binary, "python-set/requirements.lock"), "utf8");
    const changed = path.join(box.work, "requirements.lock");
    writeFileSync(changed, `${lock}\nsix==1.17.0 \\\n    --hash=sha256:${wheel.digests.sha256}\n`);
    ev(`new lock adds six==1.17.0 (${wheel.digests.sha256.slice(0, 12)}…)`);
    const second = new Box({
      ...box.o,
      name: `${box.name}-b`,
      port: box.port,
      docker: ["-v", `${changed}:/opt/pi-studio/python-set/requirements.lock:ro`],
    });
    boxes.push(second);
    await box.remove();
    await second.start();
    await second.daemonStart();
    const s = await client(second, "pin-b");
    ev(
      `the new daemon's first pass: ${flat(await s.prerequisite())} (current → ${(await second.pythonTree()).current})`,
    );
    ev("waiting out the 60 s floor, then Try again (a manual sync) builds the new set");
    await sleep(65_000);
    const sync = s.pi.syncExtensionPacks({ timeoutMs: 900_000 });
    const seen = [];
    const state = { done: false };
    sync.finally(() => {
      state.done = true;
    });
    while (!state.done) {
      const t = await second.pythonTree();
      const key = `current→${t.current} envs[${t.envs}]`;
      if (seen.at(-1) !== key) seen.push(key);
      await sleep(150);
    }
    const p = prerequisiteOf(await sync);
    ev(`while it built: ${seen.join("  ⟶  ")}`);
    ev(`result: ${flat(p)} set ${p?.setId}`);
    expect(p?.state === "ready" && p.setId !== first.setId, "a new setId is ready");
    expect(
      seen.some(
        (k) =>
          k.includes(`current→/work/psh/python/envs/${first.setId}`) || k.includes(first.setId),
      ) && seen.some((k) => k.includes(p.setId)),
      "the old environment stayed current while the new one was built",
    );
    const six = await second.exec([
      "/work/psh/python/current/bin/python",
      "-c",
      "import six, numpy, pandas, matplotlib; print(six.__version__)",
    ]);
    expect(six.code === 0, `the new environment imports (six ${six.stdout.trim()})`);
    expect(
      (await second.pythonTree()).envs.length === 1,
      "the old environment is removed after the switch",
    );
  },
);

// ─── Run ─────────────────────────────────────────────────────────────────────────────────────────

if (flags.list) {
  for (const [name, c] of Object.entries(cases)) console.log(`${name.padEnd(18)} ${c.title}`);
  process.exit(0);
}

const wanted = flags.case ? flags.case.split(",") : Object.keys(cases);
for (const name of wanted) if (!cases[name]) throw new Error(`no such case: ${name} (--list)`);
if (!existsSync(path.join(binary, "pi-studio")))
  throw new Error(`no binary at ${binary}; build one with scripts/build-binary.mjs`);
console.log(`binary ${binary}\nscratch ${scratch}`);

let failed = false;
try {
  sdk = await loadSdk(repo);
  makeCertificates(certDir);
  mkdirSync(flags.cache, { recursive: true });
  await startProxy(certDir, flags.cache);
  for (const name of wanted) await runCase(name, cases[name].title, cases[name].fn);
} finally {
  for (const box of boxes.splice(0)) await box.remove();
  for (const loop of busyLoops.splice(0)) loop.kill("SIGKILL");
  await stopProxy();
  if (flags.out) writeFileSync(flags.out, JSON.stringify(results, null, 2));
  console.log("\n─── summary");
  for (const r of results) {
    console.log(
      `${r.pass ? "PASS" : "FAIL"}  ${r.name.padEnd(18)} ${String(r.seconds).padStart(4)} s  ${r.failures.length ? `(${r.failures.length} failed: ${r.failures.join("; ")})` : ""}${r.error ? `ERROR ${r.error.split("\n")[0]}` : ""}`,
    );
    if (!r.pass) failed = true;
  }
  if (!flags.keep) {
    // The proxy ran as root: its cache is removed through docker only when asked (the cache is reused between runs).
    await run("chmod", ["-R", "u+w", scratch], { allowFail: true });
    rmSync(scratch, { recursive: true, force: true });
  } else console.log(`--keep: ${scratch} left in place`);
}
process.exit(failed ? 1 : 0);
