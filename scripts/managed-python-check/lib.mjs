// Helpers of the managed-Python live check (see README.md): the throwaway CA and the fault-injecting proxy, a
// container per case with a daemon in it, the /proc sampler, and an SDK client that records the pack broadcasts.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { docker, sleep, waitFor } from "../daemon-update-check/lib.mjs";

export { loadSdk, waitFor, sleep, run, docker } from "../daemon-update-check/lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const PASSWORD = "mpcheck-pw";
export const PROXY_CONTROL = "http://127.0.0.1:6890";
const PROXY_NAME = "mpcheck-proxy";

/** Names the proxy answers for; the daemon's containers get them through `--add-host`. */
export const FAKED_HOSTS = ["github.com", "pypi.org", "files.pythonhosted.org"];

// ─── The proxy and its CA ───────────────────────────────────────────────────────────────────────

/** Generates a throwaway CA and a server certificate for {@link FAKED_HOSTS} in `dir` (needs `openssl`). */
export function makeCertificates(dir) {
  mkdirSync(dir, { recursive: true });
  const sh = (args) => execFileSync("openssl", args, { cwd: dir, stdio: "pipe" });
  sh([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-days",
    "2",
    "-subj",
    "/CN=mpcheck test CA",
  ]);
  writeFileSync(
    path.join(dir, "san.cnf"),
    `[req]\ndistinguished_name=dn\nreq_extensions=v3\nprompt=no\n[dn]\nCN=mpcheck\n[v3]\nsubjectAltName=${FAKED_HOSTS.map((h) => `DNS:${h}`).join(",")}\n`,
  );
  sh([
    "req",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "srv.key",
    "-out",
    "srv.csr",
    "-config",
    "san.cnf",
  ]);
  sh([
    "x509",
    "-req",
    "-in",
    "srv.csr",
    "-CA",
    "ca.pem",
    "-CAkey",
    "ca.key",
    "-CAcreateserial",
    "-out",
    "srv.pem",
    "-days",
    "2",
    "-extfile",
    "san.cnf",
    "-extensions",
    "v3",
  ]);
}

/** Starts the proxy in a root container on the host network (it binds :443 and 127.0.0.1:6890). */
export async function startProxy(certDir, cacheRoot) {
  await docker(["rm", "-f", PROXY_NAME], { allowFail: true });
  mkdirSync(path.join(certDir, "cache"), { recursive: true });
  await docker([
    "run",
    "-d",
    "--name",
    PROXY_NAME,
    "--network",
    "host",
    "-v",
    `${certDir}:/dir`,
    "-v",
    `${cacheRoot}:/dir/cache`,
    "-v",
    `${path.join(here, "mitm.mjs")}:/mitm.mjs:ro`,
    "node:22-bookworm-slim",
    "node",
    "/mitm.mjs",
    "/dir",
    "6890",
    "443",
  ]);
  await waitFor(
    "the proxy answers",
    async () => (await proxy("GET", "/mode").catch(() => null)) ?? null,
    { timeoutMs: 20_000 },
  );
}

export const stopProxy = () => docker(["rm", "-f", PROXY_NAME], { allowFail: true });

/** One call of the proxy's control API. */
export async function proxy(method, url, body) {
  const init = { method, signal: AbortSignal.timeout(5000) };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fetch(`${PROXY_CONTROL}${url}`, init);
  return res.json();
}
export const proxyMode = (mode) => proxy("PUT", "/mode", mode);
export const proxyLog = () => proxy("GET", "/log");
export const proxyClear = () => proxy("POST", "/log/clear");
export const resetProxy = async () => {
  await proxyMode({
    uv: "pass",
    dropWheels: [],
    filesKbps: null,
    pythonKbps: null,
    offline: false,
  });
  await proxyClear();
};

/** What the proxy served, by kind: request count and bytes. */
export function summarizeProxy(log) {
  const kinds = {};
  for (const e of log) {
    const kind = e.rule.startsWith("uv") ? "uv" : e.rule.startsWith("no-wheels") ? "index" : e.rule;
    const k = (kinds[kind] ??= { requests: 0, bytes: 0 });
    k.requests += 1;
    k.bytes += e.status === 200 ? e.bytes : 0;
  }
  return kinds;
}
/** Requests that are not the daemon's own update check. */
export const pythonRequests = (log) =>
  log.filter((e) => !/\/daemon-updates\//.test(e.path) && !/pi-molagent/.test(e.path));
export const uvRequests = (log) => log.filter((e) => /\/astral-sh\/uv\/releases\//.test(e.path));

// ─── A container with a daemon in it ────────────────────────────────────────────────────────────

/** `dist-binary/…` of the newest single binary, unless one is named. */
export function findBinary(repo, version) {
  const dir = path.join(repo, "dist-binary");
  const name = version
    ? `pi-studio-${version}-linux-x64`
    : execFileSync("sh", ["-c", `ls -d ${dir}/pi-studio-*-linux-x64 | sort -V | tail -1`])
        .toString()
        .trim();
  return path.isAbsolute(name) ? name : path.join(dir, name);
}

export class Box {
  /**
   * @param {object} o
   * @param {string} o.name container name
   * @param {string} o.image
   * @param {string} o.scratch the case's folder (mounted at /work)
   * @param {string} o.certDir folder with ca.pem
   * @param {string} o.binary an unpacked `pi-studio-<version>-linux-x64` folder (mounted read-only at /opt/pi-studio)
   * @param {number} o.port the daemon's port, published on 127.0.0.1 unless the network is `none`
   * @param {string[]} [o.docker] more `docker run` flags (limits, a network)
   * @param {Record<string,string>} [o.env] more environment for every process of the container
   * @param {boolean} [o.faked] resolve the faked hosts to the proxy and trust its CA (default true)
   */
  constructor(o) {
    this.o = o;
    this.name = o.name;
    this.port = o.port;
    this.work = o.scratch;
    this.home = "/work/psh";
    this.bin = "/opt/pi-studio/pi-studio";
    this.none = (o.docker ?? []).join(" ").includes("--network none");
    mkdirSync(path.join(this.work, "home"), { recursive: true });
    mkdirSync(path.join(this.work, "psh"), { recursive: true });
    copyFileSync(path.join(here, "sampler.sh"), path.join(this.work, "sampler.sh"));
  }

  async start() {
    const o = this.o;
    const faked = o.faked !== false;
    const env = {
      HOME: "/work/home",
      PI_STUDIO_HOME: this.home,
      PI_CODING_AGENT_DIR: "/work/home/.pi/agent",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
      PI_STUDIO_PASSWORD: PASSWORD,
      ...(faked
        ? {
            SSL_CERT_FILE: "/ca/ca.pem",
            NODE_EXTRA_CA_CERTS: "/ca/ca.pem",
            GIT_SSL_CAINFO: "/ca/ca.pem",
          }
        : {}),
      ...o.env,
    };
    await docker(["rm", "-f", this.name], { allowFail: true });
    await docker([
      "run",
      "-d",
      "--init",
      "--name",
      this.name,
      "-u",
      `${process.getuid()}:${process.getgid()}`,
      ...(this.none ? [] : ["-p", `127.0.0.1:${this.port}:${this.port}`]),
      ...(faked && !this.none
        ? FAKED_HOSTS.flatMap((h) => ["--add-host", `${h}:host-gateway`])
        : []),
      "-v",
      `${o.binary}:/opt/pi-studio:ro`,
      "-v",
      `${o.certDir}:/ca:ro`,
      "-v",
      `${this.work}:/work`,
      "-w",
      "/work",
      ...(o.docker ?? []),
      ...Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      o.image,
      "sleep",
      "infinity",
    ]);
  }

  /** `docker exec` (the container's user and environment, plus `env`). */
  exec(argv, { env = {}, allowFail = true, timeoutMs, detach = false } = {}) {
    const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
    return docker(["exec", ...(detach ? ["-d"] : []), ...envArgs, this.name, ...argv], {
      allowFail,
      timeoutMs,
    });
  }
  sh(script, opts) {
    return this.exec(["bash", "-c", script], opts);
  }
  /** Trimmed stdout of a shell snippet. */
  async out(script, opts) {
    return (await this.sh(script, opts)).stdout.trim();
  }

  /** The command line client inside the container, JSON output. */
  cli(args, opts) {
    return this.exec(
      [this.bin, "--json", "--password", PASSWORD, "-H", `127.0.0.1:${this.port}`, ...args],
      opts,
    );
  }
  async cliJson(args, opts) {
    const res = await this.cli(args, opts);
    try {
      return JSON.parse(res.stdout);
    } catch {
      throw new Error(`pi-studio ${args.join(" ")}: ${res.stdout}${res.stderr}`);
    }
  }

  /** Starts the daemon listening on 0.0.0.0:<port> (published on the host's loopback). */
  async daemonStart(binary = this.bin, env = {}) {
    const res = await this.exec(
      [binary, "--json", "-H", `0.0.0.0:${this.port}`, "daemon", "start"],
      { env },
    );
    if (res.code !== 0) throw new Error(`daemon start: ${res.stdout}${res.stderr}`);
    await waitFor("the daemon answers", async () => (await this.health()) !== null, {
      timeoutMs: 30_000,
    });
  }
  async daemonStop() {
    await this.exec([this.bin, "--json", "daemon", "stop"]);
  }
  /** `daemon stop` then `daemon start`. */
  async restart() {
    await this.daemonStop();
    await this.daemonStart();
  }
  async pid() {
    const text = await this.out(`cat ${this.home}/pi-studio.pid 2>/dev/null`);
    return text ? Number(text) : null;
  }
  async kill9() {
    const pid = await this.pid();
    await this.sh(`kill -9 ${pid}`);
    await waitFor("the daemon is gone", async () => !(await this.alive(pid)), {
      timeoutMs: 10_000,
      intervalMs: 100,
    });
    return pid;
  }
  async alive(pid) {
    return (await this.sh(`test -d /proc/${pid}`)).code === 0;
  }
  /** `/api/health` from inside the container (bash's /dev/tcp: no curl in the image). */
  async health() {
    const res = await this.sh(
      `exec 3<>/dev/tcp/127.0.0.1/${this.port} && printf 'GET /api/health HTTP/1.0\\r\\nHost: x\\r\\n\\r\\n' >&3 && cat <&3 | tail -1`,
      { timeoutMs: 5000 },
    );
    try {
      return JSON.parse(res.stdout);
    } catch {
      return null;
    }
  }

  writeConfig(config) {
    writeFileSync(path.join(this.work, "psh/config.json"), JSON.stringify(config, null, 2));
  }

  // ---- what the sampler saw, and what is on disk ---------------------------------------------

  async startSampler() {
    await this.exec(["bash", "/work/sampler.sh", this.home], { detach: true });
    await waitFor("the sampler runs", () => existsSync(path.join(this.work, "sampler.pid")), {
      timeoutMs: 5000,
      intervalMs: 50,
    });
  }
  async stopSampler() {
    await this.sh("kill $(cat /work/sampler.pid) 2>/dev/null; true");
    await sleep(200);
  }
  /** The sampler's lines since `fromT` (seconds, `EPOCHREALTIME`). */
  samples(fromT = 0) {
    const file = path.join(this.work, "sampler.log");
    if (!existsSync(file)) return empty();
    const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    const result = empty();
    for (const line of lines) {
      const f = line.split(" ");
      const t = Number(f[1]);
      if (t < fromT) continue;
      if (f[0] === "NEW")
        result.created.push({
          t,
          pid: +f[2],
          ppid: +f[3],
          comm: f[4],
          cmd: f.slice(5).join(" ").trim(),
        });
      else if (f[0] === "UV")
        result.uv.push({
          t,
          pid: +f[2],
          ppid: +f[3],
          comm: f[4],
          nice: +f[5],
          threads: +f[6],
          hwm: +f[7],
          rss: +f[8],
        });
      else if (f[0] === "DU") result.du.push({ t, tmpKb: +f[2], tmpDirKb: +f[3], pythonKb: +f[4] });
      else if (f[0] === "CG") result.cg.push({ t, current: +f[2], peak: +f[3] });
    }
    return result;
  }

  /** The managed environment as it lies on disk. */
  async pythonTree() {
    const dir = `${this.home}/python`;
    const exists = (await this.sh(`test -e ${dir}`)).code === 0;
    if (!exists) return { exists: false };
    const [files, bytes, current, envs, uvDir, interp, tmp, state, lock] = await Promise.all([
      this.out(`find ${dir} -mindepth 1 | wc -l`),
      this.out(`du -sb ${dir} | cut -f1`),
      this.out(`readlink ${dir}/current`),
      this.out(`ls -A ${dir}/envs 2>/dev/null | tr '\\n' ' '`),
      this.out(`ls -A ${dir}/uv 2>/dev/null | tr '\\n' ' '`),
      this.out(`du -sb ${dir}/interpreters 2>/dev/null | cut -f1`),
      this.out(`ls -A ${dir}/tmp 2>/dev/null | tr '\\n' ' '`),
      this.out(`cat ${dir}/state.json 2>/dev/null`),
      this.out(`cat ${dir}/install.lock 2>/dev/null`),
    ]);
    return {
      exists: true,
      files: Number(files),
      bytes: Number(bytes),
      current,
      envs: envs.split(" ").filter(Boolean),
      uv: uvDir.split(" ").filter(Boolean),
      interpreterBytes: Number(interp || 0),
      tmp: tmp.split(" ").filter(Boolean),
      state: state ? JSON.parse(state) : null,
      lock: lock || null,
    };
  }

  async remove() {
    await docker(["rm", "-f", this.name], { allowFail: true });
  }
}

function empty() {
  return { created: [], uv: [], du: [], cg: [] };
}

/** uv's peak figures out of the sampler's `UV` lines. */
export function uvFigures(samples) {
  const byPid = new Map();
  const perTick = new Map();
  for (const s of samples.uv) {
    const known = byPid.get(s.pid) ?? {
      comm: s.comm,
      hwm: 0,
      threads: 0,
      nice: new Set(),
      ppid: s.ppid,
    };
    known.hwm = Math.max(known.hwm, s.hwm);
    known.threads = Math.max(known.threads, s.threads);
    known.nice.add(s.nice);
    byPid.set(s.pid, known);
    const key = String(s.t);
    perTick.set(key, (perTick.get(key) ?? new Set()).add(s.pid));
  }
  const processes = [...byPid.entries()].map(([pid, v]) => ({ pid, ...v, nice: [...v.nice] }));
  const uvProcesses = processes.filter((p) => p.comm === "uv");
  const children = processes.filter((p) => p.comm !== "uv");
  return {
    uvProcesses,
    children,
    distinctProcesses: processes.length,
    maxConcurrentProcesses: Math.max(0, ...[...perTick.values()].map((s) => s.size)),
    maxConcurrentUv: Math.max(
      0,
      ...[...perTick.keys()].map(
        (key) => [...perTick.get(key)].filter((pid) => byPid.get(pid).comm === "uv").length,
      ),
    ),
    peakHwmKb: Math.max(0, ...processes.map((p) => p.hwm)),
    peakThreads: Math.max(0, ...processes.map((p) => p.threads)),
    nice: [...new Set(processes.flatMap((p) => p.nice))].toSorted((a, b) => a - b),
  };
}

// ─── An SDK client that records the pack broadcasts ─────────────────────────────────────────────

/** A connected client of the daemon on `127.0.0.1:<port>`; `broadcasts` has every `extension_packs_changed`. */
export async function openPacksClient(sdk, { port, name }) {
  const { DaemonClient, PiStudioClient } = sdk;
  const daemon = new DaemonClient({
    url: `ws://127.0.0.1:${port}`,
    clientId: name,
    clientType: "cli",
    capabilities: {},
    transport: sdk.createWebSocketTransport(
      (u) => new sdk.WebSocket(u, [`pi-studio.bearer.${PASSWORD}`]),
    ),
    rpcTimeoutMs: 30_000,
  });
  const pi = new PiStudioClient(daemon);
  const broadcasts = [];
  const snapshots = [];
  pi.onExtensionPacksChanged((reason) => {
    const entry = { at: Date.now(), reason };
    broadcasts.push(entry);
    // What the workbench does on a broadcast: list again (and say what the Science row reads).
    if (reason === "prerequisite") {
      pi.listExtensionPacks()
        .then((list) => snapshots.push({ at: Date.now(), prerequisite: prerequisiteOf(list) }))
        .catch(() => {});
    }
  });
  await daemon.connect();
  return {
    name,
    pi,
    daemon,
    broadcasts,
    snapshots,
    /** The Science row's Python prerequisite right now (one list request). */
    prerequisite: async () => prerequisiteOf(await pi.listExtensionPacks()),
    close: () => daemon.close(),
  };
}

/** The `python` prerequisite of the `science` row of a list or set answer. */
export function prerequisiteOf(answer) {
  const science = answer.packs?.find((p) => p.id === "science");
  return science?.prerequisites?.find((p) => p.id === "python") ?? null;
}

export const mib = (n) => `${(n / 1048576).toFixed(1)} MiB`;
export const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
