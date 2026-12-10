#!/usr/bin/env node
// The "network" of the managed-Python live check: an HTTPS stand-in for github.com, pypi.org and
// files.pythonhosted.org. The check points those names at it with `--add-host` and trusts its throwaway CA
// with SSL_CERT_FILE (uv) and NODE_EXTRA_CA_CERTS (the daemon); the daemon and uv are the real, unmodified
// ones. Nothing in the product knows about it.
//
// It forwards to the real hosts (following redirects itself, so the three names are enough), keeps the bodies
// of what it fetched on disk so a second run needs no download, logs every request with the bytes it sent,
// and breaks things on request through a small control API on 127.0.0.1:<control-port>:
//
//   GET  /mode                 the current mode
//   PUT  /mode {…}             merge into the mode
//   GET  /log                  [{ at, host, path, status, bytes, rule }]
//   POST /log/clear
//
// Mode members:
//   uv:         "pass" | "corrupt" (one byte of the archive flipped) | "garbage" (not an archive) | "404"
//   dropWheels: ["numpy", …]   the package's index page lists no binary wheel (only sdists)
//   filesKbps:  number | null  throttle of files.pythonhosted.org downloads (keeps the packages step open)
//   pythonKbps: number | null  the same for the python-build-standalone archive
//   offline:    true           every request is answered 503 at once
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";

const [, , dir, controlPort = "6890", httpsPort = "443"] = process.argv;
if (!dir) {
  console.error("usage: mitm.mjs <dir with srv.key srv.pem> [control-port] [https-port]");
  process.exit(2);
}
const cacheDir = path.join(dir, "cache");
mkdirSync(cacheDir, { recursive: true });

const mode = { uv: "pass", dropWheels: [], filesKbps: null, pythonKbps: null, offline: false };
/** @type {{ at: number, host: string, path: string, status: number, bytes: number, rule: string }[]} */
let log = [];

/** The real body of `https://host/path`, from the disk cache or the network (redirects followed). */
async function upstream(host, urlPath, accept) {
  const key = createHash("sha256")
    .update(`${host}${urlPath}|${accept ?? ""}`)
    .digest("hex");
  const file = path.join(cacheDir, key);
  const meta = `${file}.json`;
  if (existsSync(file) && existsSync(meta)) {
    return {
      status: 200,
      type: JSON.parse(readFileSync(meta, "utf8")).type,
      body: readFileSync(file),
    };
  }
  const res = await fetch(`https://${host}${urlPath}`, {
    redirect: "follow",
    headers: { "user-agent": "mpcheck-proxy", ...(accept ? { accept } : {}) },
  });
  const body = Buffer.from(await res.arrayBuffer());
  const type = res.headers.get("content-type") ?? "application/octet-stream";
  if (res.status === 200) {
    writeFileSync(file, body);
    writeFileSync(meta, JSON.stringify({ type }));
  }
  return { status: res.status, type, body };
}

/** Writes `body` at no more than `kbps` kilobytes a second (all at once when `kbps` is null). */
async function send(res, status, type, body, kbps, gzip = false) {
  res.writeHead(status, {
    "content-type": type,
    "content-length": body.length,
    ...(gzip ? { "content-encoding": "gzip" } : {}),
  });
  if (!kbps) return void res.end(body);
  const chunk = Math.max(1024, Math.floor((kbps * 1024) / 10));
  for (let at = 0; at < body.length; at += chunk) {
    if (res.destroyed) return;
    res.write(body.subarray(at, at + chunk));
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  res.end();
}

/** The index page of a package without its binary wheels. */
function withoutWheels(json) {
  const page = JSON.parse(json);
  page.files = (page.files ?? []).filter((f) => !f.filename.endsWith(".whl"));
  return Buffer.from(JSON.stringify(page));
}

async function handle(req, res) {
  const host = (req.headers.host ?? "").replace(/:\d+$/, "");
  const urlPath = req.url ?? "/";
  const entry = { at: Date.now(), host, path: urlPath, status: 0, bytes: 0, rule: "pass" };
  log.push(entry);
  const reply = async (status, type, body, rule, kbps = null) => {
    // PyPI answers index pages gzip-compressed; so does this, so the byte counts are what a host really fetches.
    const gzip =
      /json|html/.test(type) && /gzip/.test(String(req.headers["accept-encoding"] ?? ""));
    const out = gzip ? gzipSync(body) : body;
    entry.status = status;
    entry.bytes = out.length;
    entry.rule = rule;
    await send(res, status, type, out, kbps, gzip);
  };
  try {
    if (mode.offline) return await reply(503, "text/plain", Buffer.from("offline"), "offline");
    if (host === "github.com" && urlPath.startsWith("/astral-sh/uv/releases/download/")) {
      if (mode.uv === "404")
        return await reply(404, "text/plain", Buffer.from("not found"), "uv-404");
      if (mode.uv === "garbage") {
        return await reply(
          200,
          "application/gzip",
          Buffer.from("this is not an archive\n"),
          "uv-garbage",
        );
      }
      const real = await upstream(host, urlPath);
      if (real.status !== 200) return await reply(real.status, real.type, real.body, "upstream");
      if (mode.uv === "corrupt") {
        const bytes = Buffer.from(real.body);
        bytes[Math.floor(bytes.length / 2)] ^= 0xff;
        return await reply(200, real.type, bytes, "uv-corrupt");
      }
      return await reply(200, real.type, real.body, "uv");
    }
    if (host === "github.com" && /python-build-standalone\/releases\/download\//.test(urlPath)) {
      const real = await upstream(host, urlPath);
      return await reply(real.status, real.type, real.body, "python", mode.pythonKbps);
    }
    if (host === "pypi.org" && urlPath.startsWith("/simple/")) {
      const name = urlPath.split("/")[2]?.toLowerCase();
      const real = await upstream(host, urlPath, String(req.headers.accept ?? ""));
      if (real.status === 200 && mode.dropWheels.includes(name) && real.type.includes("json")) {
        return await reply(200, real.type, withoutWheels(real.body), `no-wheels:${name}`);
      }
      return await reply(real.status, real.type, real.body, "index");
    }
    if (host === "files.pythonhosted.org") {
      const real = await upstream(host, urlPath);
      return await reply(real.status, real.type, real.body, "wheel", mode.filesKbps);
    }
    if (host === "github.com" && urlPath.startsWith("/avatsaev/pi-molagent")) {
      // The Science pack's own package (a public git repository): forwarded as it is, so `pi install` works.
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const headers = {};
      for (const name of ["content-type", "accept", "git-protocol", "content-encoding"]) {
        if (req.headers[name]) headers[name] = String(req.headers[name]);
      }
      const real = await fetch(`https://${host}${urlPath}`, {
        method: req.method,
        headers: { "user-agent": "git/2.39.5", ...headers },
        body: chunks.length ? Buffer.concat(chunks) : undefined,
        redirect: "follow",
      });
      return await reply(
        real.status,
        real.headers.get("content-type") ?? "application/octet-stream",
        Buffer.from(await real.arrayBuffer()),
        "git",
      );
    }
    return await reply(404, "text/plain", Buffer.from("not served by the check"), "other");
  } catch (err) {
    if (!res.headersSent) {
      entry.status = 502;
      res.writeHead(502).end(String(err?.message ?? err));
    } else res.destroy();
  }
}

https
  .createServer(
    { key: readFileSync(path.join(dir, "srv.key")), cert: readFileSync(path.join(dir, "srv.pem")) },
    handle,
  )
  .listen(Number(httpsPort), "0.0.0.0", () => console.log(`https on ${httpsPort}`));

http
  .createServer(async (req, res) => {
    const json = (value) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (req.method === "GET" && req.url === "/mode") return json(mode);
    if (req.method === "GET" && req.url === "/log") return json(log);
    if (req.method === "POST" && req.url === "/log/clear") {
      log = [];
      return json({ ok: true });
    }
    if (req.method === "PUT" && req.url === "/mode") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      Object.assign(mode, JSON.parse(Buffer.concat(chunks).toString("utf8")));
      return json(mode);
    }
    res.writeHead(404).end();
  })
  .listen(Number(controlPort), "127.0.0.1", () => console.log(`control on ${controlPort}`));
