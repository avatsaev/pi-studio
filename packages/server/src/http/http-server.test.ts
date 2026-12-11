import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import { SERVER_VERSION } from "../version.js";
import { createHostChecker } from "./host-allowlist.js";
import { closeHttpServer, createHttpServer } from "./http-server.js";

interface Resp {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

function listen(server: Server): Promise<number> {
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
  });
}

function call(
  port: number,
  options: { method?: string; path?: string; headers?: Record<string, string> },
): Promise<Resp> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        method: options.method ?? "GET",
        path: options.path ?? "/",
        headers: options.headers,
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers) s.close();
  servers.length = 0;
});

async function start(deps: Parameters<typeof createHttpServer>[0]): Promise<number> {
  const server = createHttpServer(deps);
  servers.push(server);
  return listen(server);
}

describe("createHostChecker", () => {
  it("allows localhost, *.localhost, and literal IPs by default", () => {
    const check = createHostChecker([]);
    expect(check("localhost:6767")).toBe(true);
    expect(check("foo.localhost")).toBe(true);
    expect(check("127.0.0.1:6767")).toBe(true);
    expect(check("[::1]:6767")).toBe(true);
    expect(check("evil.example.com")).toBe(false);
  });

  it("extends via entries, with '.'-prefix matching subdomains", () => {
    const check = createHostChecker(["app.example.com", ".trusted.dev"]);
    expect(check("app.example.com")).toBe(true);
    expect(check("other.example.com")).toBe(false);
    expect(check("trusted.dev")).toBe(true);
    expect(check("api.trusted.dev")).toBe(true);
  });

  it("disables validation when set to true", () => {
    expect(createHostChecker(true)("evil.example.com")).toBe(true);
  });
});

describe("HTTP server pipeline", () => {
  it("GET /api/health succeeds without host validation", async () => {
    const port = await start({ hostnames: [] });
    const res = await call(port, { path: "/api/health", headers: { Host: "evil.example.com" } });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      status: "ok",
      version: SERVER_VERSION,
      pid: process.pid,
    });
  });

  it("rejects a disallowed Host with 403", async () => {
    const port = await start({ hostnames: [] });
    const res = await call(port, { path: "/", headers: { Host: "evil.example.com" } });
    expect(res.status).toBe(403);
    expect(res.body).toBe("Host not allowed");
  });

  it("PI_STUDIO_HOSTNAMES=true (hostnames:true) disables host validation", async () => {
    const port = await start({ hostnames: true });
    const res = await call(port, { path: "/", headers: { Host: "evil.example.com" } });
    expect(res.status).toBe(404); // passes host check, no route → 404
  });

  it("answers 404 without CORS headers for other paths and methods", async () => {
    const port = await start({ hostnames: true });
    for (const method of ["GET", "POST", "OPTIONS"]) {
      const res = await call(port, {
        method,
        path: "/other",
        headers: { Origin: "https://app.test" },
      });
      expect(res.status).toBe(404);
      expect(Object.keys(res.headers).filter((h) => h.startsWith("access-control-"))).toEqual([]);
    }
  });

  it("serves /api/health without CORS headers", async () => {
    const port = await start({ hostnames: [] });
    const res = await call(port, { path: "/api/health", headers: { Origin: "https://app.test" } });
    expect(res.status).toBe(200);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("closeHttpServer", () => {
  it("does not wait for a request that is still in flight", async () => {
    const server = createServer(() => {
      // never answers
    });
    const port = await listen(server);
    const hungUp = Promise.withResolvers<void>();
    const received = once(server, "request");
    const req = request({ host: "127.0.0.1", port, path: "/" });
    req.on("error", () => hungUp.resolve());
    req.end();
    await received;

    await closeHttpServer(server);

    await hungUp.promise;
    expect(server.listening).toBe(false);
  });

  it("resolves for a server that is not listening", async () => {
    await closeHttpServer(createHttpServer());
  });
});

describe("a connection that never finishes its headers", () => {
  it("is closed after headersTimeoutMs, and one that does finish is not", async () => {
    const port = await start({ headersTimeoutMs: 400 });

    const silent = connect(port, "127.0.0.1");
    const closed = Promise.withResolvers<string>();
    let received = "";
    silent.on("data", (chunk) => (received += String(chunk)));
    silent.on("close", () => closed.resolve(received));
    const startedAt = Date.now();

    const health = await call(port, { path: "/api/health" });
    expect(health.status).toBe(200);

    await closed.promise;
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(300);
    expect(elapsed).toBeLessThan(4_000);
    expect(received).toContain("408");
  });
});
