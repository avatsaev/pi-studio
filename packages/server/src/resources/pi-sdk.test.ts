import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { getOrCreatePiDeviceId } from "./pi-sdk.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let dir: string | undefined;

afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("getOrCreatePiDeviceId", () => {
  it("creates a UUID in the agent dir's settings.json and returns the same one afterwards", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-device-id-"));
    const first = getOrCreatePiDeviceId(dir);
    expect(first).toMatch(UUID);
    // Pi queues the write; a login takes far longer than this, so wait for it to land.
    await vi.waitFor(async () => {
      const saved = JSON.parse(await readFile(join(dir!, "settings.json"), "utf8")) as {
        deviceId?: string;
      };
      expect(saved.deviceId).toBe(first);
    });
    expect(getOrCreatePiDeviceId(dir)).toBe(first);
  });
});
