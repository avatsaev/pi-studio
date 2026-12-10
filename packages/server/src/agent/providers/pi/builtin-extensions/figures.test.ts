import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { figureDetailsSchema, type Figure } from "@av-pi-studio/protocol";
import type * as PiModule from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resizeMock = vi.hoisted(() => vi.fn());

vi.mock("@earendil-works/pi-coding-agent", async (importOriginal) => {
  const actual = await importOriginal<typeof PiModule>();
  return { ...actual, resizeImage: resizeMock };
});

import figuresExtension, { createFiguresExtension } from "./figures.js";

interface ToolResult {
  content: Array<{ type: string; text?: string; data?: string }>;
  details: unknown;
}

interface RegisteredTool {
  name: string;
  executionMode?: string;
  promptGuidelines?: string[];
  execute(
    id: string,
    params: Record<string, unknown>,
    signal: undefined,
    onUpdate: undefined,
    ctx: unknown,
  ): Promise<ToolResult>;
}

interface FakePi {
  tools: RegisteredTool[];
  handlers: Map<string, () => void>;
  api: { registerTool(tool: RegisteredTool): void; on(event: string, handler: () => void): void };
}

function fakePi(): FakePi {
  const pi: FakePi = {
    tools: [],
    handlers: new Map(),
    api: {
      registerTool: (tool) => void pi.tools.push(tool),
      on: (event, handler) => void pi.handlers.set(event, handler),
    },
  };
  return pi;
}

/** A PNG header only: signature and IHDR with the given size. Enough for sniffing and the size read. */
function pngHeader(width: number, height: number, padding = 0, seed = 0): Buffer {
  const header = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0);
  header.writeUInt32BE(13, 8);
  header.write("IHDR", 12, "ascii");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, Buffer.alloc(padding, seed)]);
}

let work: string;

function ctx(base: { model: { input: string[] } } = VISION): unknown {
  return { ...base, cwd: work };
}

const VISION = { cwd: "", model: { input: ["text", "image"] } };
const TEXT_ONLY = { cwd: "", model: { input: ["text"] } };

async function show(
  tool: RegisteredTool,
  params: Record<string, unknown>,
  c: unknown = ctx(),
): Promise<{ result: ToolResult; figure: Figure }> {
  const result = await tool.execute("call", params, undefined, undefined, c);
  return { result, figure: figureDetailsSchema.parse(result.details).figure };
}

describe("show_figure extension", () => {
  let root: string;
  let figuresDir: string;
  let agentDir: string;
  let pi: FakePi;

  function load(limit?: number): RegisteredTool {
    pi = fakePi();
    createFiguresExtension(limit === undefined ? {} : { storeLimitBytes: limit })(pi.api as never);
    const tool = pi.tools[0];
    if (!tool) throw new Error("show_figure was not registered");
    return tool;
  }

  async function newPng(name: string, padding = 100, seed = 1, w = 800, h = 600): Promise<string> {
    const file = join(work, name);
    await writeFile(file, pngHeader(w, h, padding, seed));
    return file;
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "figures-test-"));
    figuresDir = join(root, "figures");
    work = join(root, "work");
    await mkdir(work);
    agentDir = join(figuresDir, "agent-1");
    process.env["PI_STUDIO_FIGURES_DIR"] = figuresDir;
    process.env["PI_STUDIO_AGENT_ID"] = "agent-1";
    resizeMock.mockReset();
    resizeMock.mockResolvedValue({
      data: "UFJFVklFVw==",
      mimeType: "image/png",
      width: 10,
      height: 10,
      originalWidth: 800,
      originalHeight: 600,
      wasResized: true,
    });
  });

  afterEach(async () => {
    delete process.env["PI_STUDIO_FIGURES_DIR"];
    delete process.env["PI_STUDIO_AGENT_ID"];
    await chmod(join(work, "data.csv"), 0o644).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  it("copies the bytes under <sha256>.<ext> and refreshes the time on a repeat", async () => {
    const tool = load();
    const file = await newPng("a.png", 500);
    const first = await show(tool, { path: file });
    expect(first.figure.snapshot).toBe(join(agentDir, `${first.figure.sha256}.png`));
    expect(await readFile(first.figure.snapshot)).toEqual(await readFile(file));
    expect(first.figure).toMatchObject({
      version: 1,
      mimeType: "image/png",
      width: 800,
      height: 600,
      title: "a",
      source: file,
    });
    const old = new Date(2020, 1, 1);
    await utimes(first.figure.snapshot, old, old);
    const second = await show(tool, { path: file });
    expect(second.figure.snapshot).toBe(first.figure.snapshot);
    expect(await readdir(agentDir)).toEqual([`${first.figure.sha256}.png`]);
    expect((await stat(first.figure.snapshot)).mtimeMs).toBeGreaterThan(old.getTime() + 1000);
  });

  it("registers a sequential tool with the three-figures guideline", () => {
    const tool = load();
    expect(tool.name).toBe("show_figure");
    expect(tool.executionMode).toBe("sequential");
    expect(tool.promptGuidelines?.join(" ")).toContain("at most three figures per reply");
  });

  it("copies the script with its extension, skips a 2 MiB script, and never opens the data file", async () => {
    const tool = load();
    const file = await newPng("a.png");
    const script = join(work, "plot.py");
    await writeFile(script, "print('hi')\n");
    const data = join(work, "data.csv");
    await writeFile(data, "x,y\n");
    await chmod(data, 0o000);
    const ok = await show(tool, { path: file, script, data });
    expect(ok.figure.script).toBe(script);
    expect(ok.figure.data).toBe(data);
    expect(ok.figure.scriptSnapshot).toMatch(/[0-9a-f]{64}\.py$/);
    expect(await readFile(ok.figure.scriptSnapshot as string, "utf8")).toBe("print('hi')\n");

    const big = join(work, "big.ipynb");
    await writeFile(big, Buffer.alloc(2 * 1024 * 1024, 65));
    const skipped = await show(tool, { path: file, script: big });
    expect(skipped.figure.script).toBe(big);
    expect(skipped.figure.scriptSnapshot).toBeUndefined();
    expect(await readdir(agentDir)).toHaveLength(2);
  });

  it("leaves a missing script and data out of the details", async () => {
    const tool = load();
    const { figure } = await show(tool, {
      path: await newPng("a.png"),
      script: "nope.py",
      data: "nope.csv",
    });
    expect(figure.script).toBeUndefined();
    expect(figure.data).toBeUndefined();
  });

  it("attaches a look for a vision model and the same text without one", async () => {
    const tool = load();
    const file = await newPng("a.png");
    const withLook = await show(tool, { path: file });
    expect(withLook.result.content.map((c) => c.type)).toEqual(["text", "image"]);
    const text = withLook.result.content[0]?.text;
    expect(resizeMock).toHaveBeenCalledWith(expect.any(Uint8Array), "image/png", {
      maxWidth: 1024,
      maxHeight: 1024,
      maxBytes: 128 * 1024,
    });

    const textModel = await show(tool, { path: file }, ctx(TEXT_ONLY));
    const noLook = await show(tool, { path: file, look: false });
    expect(textModel.result.content).toHaveLength(1);
    expect(noLook.result.content).toHaveLength(1);
    expect(textModel.result.content[0]?.text).toBe(text);
    expect(noLook.result.content[0]?.text).toBe(text);
  });

  it("attaches no look for an SVG, and no look when the resize throws or returns null", async () => {
    const tool = load();
    const svg = join(work, "chart.svg");
    await writeFile(
      svg,
      '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"></svg>',
    );
    const shown = await show(tool, { path: svg });
    expect(shown.figure).toMatchObject({ mimeType: "image/svg+xml", width: 320, height: 200 });
    expect(shown.result.content).toHaveLength(1);
    expect(resizeMock).not.toHaveBeenCalled();

    const file = await newPng("a.png");
    resizeMock.mockRejectedValueOnce(new Error("boom"));
    expect((await show(tool, { path: file })).result.content).toHaveLength(1);
    resizeMock.mockResolvedValueOnce(null);
    expect((await show(tool, { path: file })).result.content).toHaveLength(1);
  });

  it("does not decode a 15000x15000 PNG", async () => {
    const tool = load();
    const file = join(work, "huge.png");
    await writeFile(file, pngHeader(15000, 15000));
    const { figure, result } = await show(tool, { path: file });
    expect(figure).toMatchObject({ width: 15000, height: 15000 });
    expect(result.content).toHaveLength(1);
    expect(resizeMock).not.toHaveBeenCalled();
  });

  it("attaches three looks in forty calls, resets on turn_start, and counts only attached looks", async () => {
    const tool = load();
    const file = await newPng("a.png");
    const texts: string[] = [];
    let images = 0;
    for (let i = 0; i < 40; i += 1) {
      const { result } = await show(tool, { path: file });
      texts.push(result.content[0]?.text ?? "");
      images += result.content.filter((c) => c.type === "image").length;
    }
    expect(images).toBe(3);
    expect(texts.filter((t) => t.includes("Not looked at: three looks per reply."))).toHaveLength(
      37,
    );
    expect(texts.slice(0, 3).some((t) => t.includes("Not looked"))).toBe(false);

    pi.handlers.get("turn_start")?.();
    const again = await show(tool, { path: file });
    expect(again.result.content.map((c) => c.type)).toEqual(["text", "image"]);

    pi.handlers.get("turn_start")?.();
    for (let i = 0; i < 5; i += 1) await show(tool, { path: file, look: false });
    resizeMock.mockResolvedValueOnce(null);
    await show(tool, { path: file });
    resizeMock.mockRejectedValueOnce(new Error("x"));
    await show(tool, { path: file });
    for (let i = 0; i < 3; i += 1) {
      expect((await show(tool, { path: file })).result.content).toHaveLength(2);
    }
    expect((await show(tool, { path: file })).result.content[0]?.text).toContain("Not looked at");
  });

  it("keeps the store under its limit, removing the oldest and keeping the newest", async () => {
    const limit = 1000;
    const tool = load(limit);
    const snapshots: string[] = [];
    for (let i = 0; i < 12; i += 1) {
      const { figure } = await show(tool, {
        path: await newPng(`f${i}.png`, 200, i + 1),
        look: false,
      });
      snapshots.push(figure.snapshot);
      await utimes(figure.snapshot, new Date(2021, 0, 1, 0, 0, i), new Date(2021, 0, 1, 0, 0, i));
      const sizes = await Promise.all(
        (await readdir(agentDir)).map(async (n) => (await stat(join(agentDir, n))).size),
      );
      expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(limit);
    }
    const left = await readdir(agentDir);
    expect(left).toContain(snapshots[11]?.split("/").pop());
    expect(left).not.toContain(snapshots[0]?.split("/").pop());
  });

  it("throws, naming the cause, and leaves no temporary file", async () => {
    const tool = load();
    await expect(show(tool, { path: join(work, "missing.png") })).rejects.toThrow(/does not exist/);
    const big = join(work, "big.png");
    await writeFile(big, pngHeader(10, 10, 21 * 1024 * 1024));
    await expect(show(tool, { path: big })).rejects.toThrow(/21\.\d MiB.*20\.0 MiB/);
    const pdf = join(work, "doc.pdf");
    await writeFile(pdf, "%PDF-1.7\n");
    await expect(show(tool, { path: pdf })).rejects.toThrow(/PNG or SVG/);
    await expect(show(tool, { path: work })).rejects.toThrow(/not a regular file/);
    const left = await readdir(agentDir).catch(() => []);
    expect(left).toEqual([]);
  });

  it("removes the temporary file when the copy fails", async () => {
    const tool = load();
    const file = await newPng("a.png");
    await mkdir(agentDir, { recursive: true });
    await chmod(agentDir, 0o500);
    try {
      await expect(show(tool, { path: file })).rejects.toThrow(/snapshot/);
    } finally {
      await chmod(agentDir, 0o700);
    }
    expect(await readdir(agentDir)).toEqual([]);
  });

  it("registers nothing without the environment variables or when the load throws", () => {
    delete process.env["PI_STUDIO_FIGURES_DIR"];
    figuresExtension(fakePi().api as never);
    const none = fakePi();
    figuresExtension(none.api as never);
    expect(none.tools).toEqual([]);

    process.env["PI_STUDIO_FIGURES_DIR"] = figuresDir;
    delete process.env["PI_STUDIO_AGENT_ID"];
    figuresExtension(none.api as never);
    expect(none.tools).toEqual([]);

    process.env["PI_STUDIO_AGENT_ID"] = "agent-1";
    const throwing = {
      registerTool: (): void => {
        throw new Error("load failed");
      },
      on: (): void => {
        throw new Error("load failed");
      },
    };
    expect(() => figuresExtension(throwing as never)).not.toThrow();
  });
});
