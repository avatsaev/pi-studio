import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { agentFiguresDir } from "../agent/figure-store.js";
import { silentLogger } from "../logging/logger.js";
import { connectTestClient, listeningPort } from "../test-support/daemon-test-client.js";
import type { TestClient } from "../test-support/daemon-test-client.js";
import { startDaemon } from "./bootstrap.js";
import type { DaemonHandle } from "./bootstrap.js";

/**
 * Figure folders and their agents (swe/features/timeline-figures.md P1, L10), on a real daemon with the mock provider:
 * the start-up sweep removes a folder no agent owns (after listening) and keeps the folders of live and archived
 * agents, and deleting an agent removes its folder while archiving keeps it.
 */

let handle: DaemonHandle | undefined;
let client: TestClient | undefined;

afterEach(async () => {
  await client?.close();
  client = undefined;
  await handle?.close();
  handle = undefined;
});

const LIVE = "11111111-1111-4111-8111-111111111111";
const ARCHIVED = "22222222-2222-4222-8222-222222222222";
const ORPHAN = "33333333-3333-4333-8333-333333333333";

function home(): string {
  const dir = mkdtempSync(join(tmpdir(), "pi-studio-figures-cleanup-"));
  const piHome = mkdtempSync(join(tmpdir(), "pi-studio-figures-cleanup-pihome-"));
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({ daemon: { piHome, extensions: { autoSync: false } } }),
    "utf8",
  );
  const folder = join(dir, "agents", "tmp");
  mkdirSync(folder, { recursive: true });
  const base = {
    provider: "mock",
    cwd: "/tmp",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    labels: {},
    lastStatus: "idle",
  };
  writeFileSync(join(folder, `${LIVE}.json`), JSON.stringify({ ...base, id: LIVE }));
  writeFileSync(
    join(folder, `${ARCHIVED}.json`),
    JSON.stringify({ ...base, id: ARCHIVED, archivedAt: "2026-02-01T00:00:00.000Z" }),
  );
  for (const id of [LIVE, ARCHIVED, ORPHAN]) {
    mkdirSync(agentFiguresDir(dir, id), { recursive: true });
    writeFileSync(join(agentFiguresDir(dir, id), `${"a".repeat(64)}.png`), "x");
  }
  return dir;
}

async function boot(dir: string): Promise<TestClient> {
  handle = startDaemon({ host: "127.0.0.1", port: 0, home: dir, logger: silentLogger() });
  client = await connectTestClient(await listeningPort(handle.httpServer));
  return client;
}

describe("figure folders, real daemon", () => {
  it("sweeps a folder no agent owns at start, keeps live and archived agents' folders, and removes a deleted agent's", async () => {
    const dir = home();
    const c = await boot(dir);

    await vi.waitFor(() => expect(existsSync(agentFiguresDir(dir, ORPHAN))).toBe(false), {
      timeout: 4000,
      interval: 15,
    });
    expect(existsSync(agentFiguresDir(dir, LIVE))).toBe(true);
    expect(existsSync(agentFiguresDir(dir, ARCHIVED))).toBe(true);

    // Archiving keeps the figures; deleting removes them.
    await c.rpc("archive_agent", { agentId: LIVE });
    expect(existsSync(agentFiguresDir(dir, LIVE))).toBe(true);
    const deleted = await c.rpc("delete_agent", { agentId: LIVE });
    expect(deleted.ok).toBe(true);
    expect(existsSync(agentFiguresDir(dir, LIVE))).toBe(false);
    expect(existsSync(agentFiguresDir(dir, ARCHIVED))).toBe(true);
  }, 15000);
});
