import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  CustomProviderService,
  ENDPOINT_SYNC_INTERVAL_MS,
  ENDPOINT_SYNC_MAX_PAUSE_MS,
  fetchEndpointModels,
  NO_KEY_PLACEHOLDER,
  providerIdFromName,
  stripJsonComments,
} from "./custom-providers.js";
import type { PiAuthRuntime } from "./pi-auth-runtime.js";

/**
 * Custom OpenAI-compatible providers: the model-list fetch against a fake endpoint, and the
 * `models.json` read-modify-write against a real temp file (what Pi reads must stay valid, every
 * entry the daemon does not own must survive).
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fakeRuntime(overrides: Partial<PiAuthRuntime> = {}): PiAuthRuntime {
  return {
    listProviders: async () => [],
    checkAuth: async () => ({ configured: true }),
    login: async () => ({ type: "api_key" }),
    logout: async () => ({ stillConfigured: false }),
    authPathLabel: () => "/x/auth.json",
    builtinProviderIds: async () => new Set(["openai", "anthropic"]),
    reloadProvider: async () => {},
    storeApiKey: async () => {},
    resolveApiKey: async () => undefined,
    ...overrides,
  };
}

describe("fetchEndpointModels", () => {
  it("reads an OpenAI list, sends the key as a bearer token, de-duplicates and sorts", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse({
        data: [{ id: "zeta" }, { id: "alpha", max_model_len: 32768 }, { id: "zeta" }, { nope: 1 }],
      }),
    );
    const result = await fetchEndpointModels("https://x/v1", "sk-1", fetchImpl as never);
    expect(result).toEqual({
      ok: true,
      models: [{ id: "alpha", contextWindow: 32768 }, { id: "zeta" }],
    });
    expect(fetchImpl).toHaveBeenCalledWith(
      "https://x/v1/models",
      expect.objectContaining({
        headers: expect.objectContaining({ authorization: "Bearer sk-1" }),
      }),
    );
  });

  it("accepts a bare array and sends no authorization header without a key", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse([{ id: "m" }]),
    );
    const result = await fetchEndpointModels(
      "http://localhost:1/v1",
      undefined,
      fetchImpl as never,
    );
    expect(result.ok).toBe(true);
    const headers = new Headers(fetchImpl.mock.calls[0]?.[1].headers);
    expect(headers.has("authorization")).toBe(false);
  });

  it("names a rejected key, an unreachable host and a non-list answer", async () => {
    const unauthorized = await fetchEndpointModels("https://x/v1", "bad", (async () =>
      jsonResponse({}, 401)) as never);
    expect(unauthorized).toMatchObject({ ok: false, error: "models_fetch_failed" });
    expect(unauthorized.ok === false && unauthorized.message).toContain("HTTP 401");
    expect(unauthorized.ok === false && unauthorized.message).toContain("API key");

    const down = await fetchEndpointModels("https://x/v1", undefined, (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED 127.0.0.1:9") });
    }) as never);
    expect(down.ok === false && down.message).toContain("ECONNREFUSED");

    const html = await fetchEndpointModels(
      "https://x/v1",
      undefined,
      (async () => new Response("<html>", { status: 200 })) as never,
    );
    expect(html).toMatchObject({ ok: false, error: "models_fetch_failed" });

    const empty = await fetchEndpointModels("https://x/v1", undefined, (async () =>
      jsonResponse({ data: [] })) as never);
    expect(empty).toMatchObject({ ok: false, error: "no_models" });
  });
});

describe("providerIdFromName / stripJsonComments", () => {
  it("derives a lowercase dashed id and nothing from a name without letters", () => {
    expect(providerIdFromName("My Lab (vLLM)")).toBe("my-lab-vllm");
    expect(providerIdFromName("---")).toBe("");
  });

  it("strips comments and trailing commas but not the same text inside a string", () => {
    const text = '{ "a": "http://x//y", // note\n "b": [1, 2,], }';
    expect(JSON.parse(stripJsonComments(text))).toEqual({ a: "http://x//y", b: [1, 2] });
  });
});

describe("CustomProviderService", () => {
  let dir: string;
  let modelsPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "custom-providers-"));
    modelsPath = join(dir, "agent", "models.json");
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function service(opts: { fetch?: typeof fetch; runtime?: PiAuthRuntime }): CustomProviderService {
    return new CustomProviderService({
      runtime: opts.runtime ?? fakeRuntime(),
      modelsPath,
      fetch:
        opts.fetch ?? ((async () => jsonResponse({ data: [{ id: "m1" }, { id: "m2" }] })) as never),
    });
  }

  async function readJson(): Promise<Record<string, unknown>> {
    return JSON.parse(await readFile(modelsPath, "utf8")) as Record<string, unknown>;
  }

  it("creates the provider with the fetched models, keeps the key out of models.json and stores it as a credential", async () => {
    const storeApiKey = vi.fn(async () => {});
    const reloadProvider = vi.fn(async () => {});
    const result = await service({ runtime: fakeRuntime({ storeApiKey, reloadProvider }) }).save({
      name: "My Lab",
      baseUrl: "https://llm.example.com/v1/",
      apiKey: "sk-secret",
    });

    expect(result).toEqual({ ok: true, provider: "my-lab", models: ["m1", "m2"] });
    const text = await readFile(modelsPath, "utf8");
    expect(text).not.toContain("sk-secret");
    expect(JSON.parse(text)).toEqual({
      providers: {
        "my-lab": {
          name: "My Lab",
          baseUrl: "https://llm.example.com/v1",
          api: "openai-completions",
          models: [{ id: "m1" }, { id: "m2" }],
        },
      },
    });
    expect(reloadProvider).toHaveBeenCalledWith("my-lab");
    expect(storeApiKey).toHaveBeenCalledWith("my-lab", "sk-secret");
    expect((await stat(modelsPath)).mode & 0o777).toBe(0o600);
  });

  it("gives a provider created without a key the placeholder key so Pi offers its models", async () => {
    const storeApiKey = vi.fn(async () => {});
    await service({ runtime: fakeRuntime({ storeApiKey }) }).save({
      name: "Local",
      baseUrl: "http://localhost:11434/v1",
    });
    const entry = (await readJson()).providers as Record<string, Record<string, unknown>>;
    expect(entry.local?.apiKey).toBe(NO_KEY_PLACEHOLDER);
    expect(storeApiKey).not.toHaveBeenCalled();
  });

  it("keeps every other entry and top-level field of models.json", async () => {
    await mkdirp(dir);
    await writeFile(
      modelsPath,
      `{
  // my own
  "$schema": "https://pi.dev/schemas/models.schema.json",
  "providers": {
    "ollama": { "baseUrl": "http://localhost:11434/v1", "api": "openai-completions", "apiKey": "ollama", "models": [{ "id": "q" }], },
    "anthropic": { "baseUrl": "https://proxy.example.com/v1" }
  }
}`,
    );
    await service({}).save({ name: "My Lab", baseUrl: "https://x/v1" });
    const doc = await readJson();
    expect(doc.$schema).toBe("https://pi.dev/schemas/models.schema.json");
    const providers = doc.providers as Record<string, unknown>;
    expect(Object.keys(providers).toSorted()).toEqual(["anthropic", "my-lab", "ollama"]);
    expect(providers.anthropic).toEqual({ baseUrl: "https://proxy.example.com/v1" });
  });

  it("refuses a name that is a built-in or an existing provider, and writes nothing", async () => {
    const taken = await service({}).save({ name: "OpenAI", baseUrl: "https://x/v1" });
    expect(taken).toMatchObject({ ok: false, error: "provider_exists" });
    await expect(stat(modelsPath)).rejects.toThrow();

    await service({}).save({ name: "Lab", baseUrl: "https://x/v1" });
    const again = await service({}).save({ name: "Lab", baseUrl: "https://x/v1" });
    expect(again).toMatchObject({ ok: false, error: "provider_exists" });
  });

  it("writes nothing when the endpoint cannot be reached or lists no models", async () => {
    const result = await service({
      fetch: (async () => jsonResponse({}, 500)) as never,
    }).save({ name: "Lab", baseUrl: "https://x/v1" });
    expect(result).toMatchObject({ ok: false, error: "models_fetch_failed" });
    await expect(stat(modelsPath)).rejects.toThrow();
  });

  it("never rewrites a models.json it cannot read", async () => {
    await mkdirp(dir);
    await writeFile(modelsPath, "{ not json");
    const result = await service({}).save({ name: "Lab", baseUrl: "https://x/v1" });
    expect(result).toMatchObject({ ok: false, error: "models_json_unreadable" });
    expect(await readFile(modelsPath, "utf8")).toBe("{ not json");
  });

  it("edits a custom provider: refetches with the stored key, keeps the hand-tuned model definition", async () => {
    await service({}).save({ name: "Lab", baseUrl: "https://x/v1", apiKey: "k" });
    const doc = await readJson();
    const providers = doc.providers as Record<string, { models: unknown[] }>;
    providers.lab!.models = [{ id: "m1", contextWindow: 999, reasoning: true }];
    await writeFile(modelsPath, JSON.stringify(doc));

    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      jsonResponse({ data: [{ id: "m1" }, { id: "m3" }] }),
    );
    const resolveApiKey = vi.fn(async () => "stored-key");
    const result = await service({
      fetch: fetchImpl as never,
      runtime: fakeRuntime({ resolveApiKey }),
    }).save({ provider: "lab", name: "Lab 2", baseUrl: "https://y/v1" });

    expect(result).toEqual({ ok: true, provider: "lab", models: ["m1", "m3"] });
    expect(new Headers(fetchImpl.mock.calls[0]?.[1].headers).get("authorization")).toBe(
      "Bearer stored-key",
    );
    const saved = (await readJson()).providers as Record<string, Record<string, unknown>>;
    expect(saved.lab).toMatchObject({
      name: "Lab 2",
      baseUrl: "https://y/v1",
      models: [{ id: "m1", contextWindow: 999, reasoning: true }, { id: "m3" }],
    });
  });

  it("refuses to edit or remove a built-in provider or one it did not create as custom", async () => {
    await mkdirp(dir);
    await writeFile(
      modelsPath,
      JSON.stringify({ providers: { anthropic: { baseUrl: "https://p/v1" } } }),
    );
    const svc = service({});
    expect(
      await svc.save({ provider: "anthropic", name: "A", baseUrl: "https://x/v1" }),
    ).toMatchObject({
      error: "unknown_provider",
    });
    expect(await svc.remove("anthropic")).toMatchObject({ ok: false, error: "unknown_provider" });
    expect(await svc.remove("nothing")).toMatchObject({ ok: false, error: "unknown_provider" });
  });

  it("removes only the one provider's entry and logs its credential out", async () => {
    const logout = vi.fn(async () => ({ stillConfigured: false }));
    const svc = service({ runtime: fakeRuntime({ logout }) });
    await svc.save({ name: "One", baseUrl: "https://x/v1" });
    await svc.save({ name: "Two", baseUrl: "https://x/v1" });
    expect(await svc.remove("one")).toEqual({ ok: true });
    const providers = (await readJson()).providers as Record<string, unknown>;
    expect(Object.keys(providers)).toEqual(["two"]);
    expect(logout).toHaveBeenCalledWith("one");
  });

  it("reports key_not_saved when the credential write fails after the provider was written", async () => {
    const result = await service({
      runtime: fakeRuntime({
        storeApiKey: async () => {
          throw new Error("auth.json locked");
        },
      }),
    }).save({ name: "Lab", baseUrl: "https://x/v1", apiKey: "k" });
    expect(result).toMatchObject({ ok: false, provider: "lab", error: "key_not_saved" });
    expect(((await readJson()).providers as Record<string, unknown>).lab).toBeDefined();
  });

  it("annotates only custom rows with their endpoint and model count", async () => {
    const svc = service({});
    await svc.save({ name: "Lab", baseUrl: "https://x/v1" });
    const rows = await svc.annotate([
      { id: "openai", name: "OpenAI", authTypes: ["api_key"], configured: false },
      { id: "lab", name: "Lab", authTypes: ["api_key"], configured: true },
    ]);
    expect(rows[0]?.customEndpoint).toBeUndefined();
    expect(rows[1]?.customEndpoint).toEqual({ baseUrl: "https://x/v1", modelCount: 2 });
  });

  it("serializes concurrent saves so neither provider is lost", async () => {
    const svc = service({});
    const [a, b] = await Promise.all([
      svc.save({ name: "Alpha", baseUrl: "https://x/v1" }),
      svc.save({ name: "Beta", baseUrl: "https://x/v1" }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    const providers = (await readJson()).providers as Record<string, unknown>;
    expect(Object.keys(providers).toSorted()).toEqual(["alpha", "beta"]);
  });
});

/** A keyless custom provider entry listing `models`. */
function lab(models: unknown[]): Record<string, unknown> {
  return {
    name: "Lab",
    baseUrl: "https://lab.example/v1",
    api: "openai-completions",
    apiKey: NO_KEY_PLACEHOLDER,
    models,
  };
}

describe("CustomProviderService.syncEndpoints", () => {
  let dir: string;
  let modelsPath: string;
  let clock: { now: number };
  /** What the fake endpoint lists now; `null` answers HTTP 503. */
  let served: string[] | null;
  let fetchImpl: Mock<(url: string, init: RequestInit) => Promise<Response>>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "custom-providers-sync-"));
    modelsPath = join(dir, "agent", "models.json");
    clock = { now: 1_000_000 };
    served = ["m1", "m2"];
    fetchImpl = vi.fn(async (_url: string, _init: RequestInit) =>
      served === null
        ? jsonResponse({}, 503)
        : jsonResponse({ data: served.map((id) => ({ id })) }),
    );
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function writeModels(providers: Record<string, unknown>): Promise<void> {
    await mkdirp(dir);
    await writeFile(modelsPath, JSON.stringify({ providers }));
  }

  async function listed(): Promise<Record<string, Record<string, unknown>>> {
    const doc = JSON.parse(await readFile(modelsPath, "utf8")) as Record<string, unknown>;
    return doc.providers as Record<string, Record<string, unknown>>;
  }

  function service(runtime: Partial<PiAuthRuntime> = {}): CustomProviderService {
    return new CustomProviderService({
      runtime: fakeRuntime(runtime),
      modelsPath,
      fetch: fetchImpl as never,
      now: () => clock.now,
    });
  }

  it("adds a model the endpoint now lists, keeps hand-tuned definitions, and reloads the provider", async () => {
    await writeModels({ lab: lab([{ id: "m1", contextWindow: 8192, reasoning: true }]) });
    const reloadProvider = vi.fn(async () => {});
    await service({ reloadProvider }).syncEndpoints();

    expect((await listed()).lab?.models).toEqual([
      { id: "m1", contextWindow: 8192, reasoning: true },
      { id: "m2" },
    ]);
    expect(reloadProvider).toHaveBeenCalledWith("lab");
    // The placeholder key of a keyless endpoint is never sent.
    expect(new Headers(fetchImpl.mock.calls[0]?.[1].headers).has("authorization")).toBe(false);
  });

  it("sends the stored key and leaves models.json alone while the endpoint's ids are unchanged", async () => {
    await writeModels({ lab: lab([{ id: "m2" }, { id: "m1" }]) });
    const before = await stat(modelsPath);
    const reloadProvider = vi.fn(async () => {});
    await service({ reloadProvider, resolveApiKey: async () => "sk-1" }).syncEndpoints();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchImpl.mock.calls[0]?.[1].headers).get("authorization")).toBe(
      "Bearer sk-1",
    );
    expect((await stat(modelsPath)).mtimeMs).toBe(before.mtimeMs);
    expect(reloadProvider).not.toHaveBeenCalled();
  });

  it("asks an endpoint at most once per interval, and concurrent callers share one pass", async () => {
    await writeModels({ lab: lab([{ id: "m1" }, { id: "m2" }]) });
    const svc = service();
    await Promise.all([svc.syncEndpoints(), svc.syncEndpoints(), svc.syncEndpoints()]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clock.now += ENDPOINT_SYNC_INTERVAL_MS - 1;
    await svc.syncEndpoints();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    clock.now += 1;
    served = ["m1", "m2", "m3"];
    await svc.syncEndpoints();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect((await listed()).lab?.models).toEqual([{ id: "m1" }, { id: "m2" }, { id: "m3" }]);
  });

  it("keeps the list when the endpoint fails and pauses longer after each failure, up to the cap", async () => {
    await writeModels({ lab: lab([{ id: "m1" }]) });
    served = null;
    const svc = service();
    const pauses: number[] = [];
    await svc.syncEndpoints();
    for (let failure = 0; failure < 5; failure += 1) {
      // Advance in interval steps until the next pass asks the endpoint again.
      const seen = fetchImpl.mock.calls.length;
      let waited = 0;
      while (fetchImpl.mock.calls.length === seen) {
        waited += ENDPOINT_SYNC_INTERVAL_MS;
        clock.now += ENDPOINT_SYNC_INTERVAL_MS;
        await svc.syncEndpoints();
      }
      pauses.push(waited);
    }
    expect(pauses).toEqual([30_000, 60_000, 120_000, 240_000, ENDPOINT_SYNC_MAX_PAUSE_MS]);
    expect((await listed()).lab?.models).toEqual([{ id: "m1" }]);

    // A success resets the pause.
    served = ["m1"];
    clock.now += ENDPOINT_SYNC_MAX_PAUSE_MS;
    await svc.syncEndpoints();
    served = null;
    clock.now += ENDPOINT_SYNC_INTERVAL_MS;
    await svc.syncEndpoints();
    const afterReset = fetchImpl.mock.calls.length;
    clock.now += ENDPOINT_SYNC_INTERVAL_MS;
    await svc.syncEndpoints();
    expect(fetchImpl.mock.calls.length).toBe(afterReset + 1);
  });

  it("syncs only custom endpoints, and an endpoint listing nothing changes nothing", async () => {
    await writeModels({
      lab: lab([{ id: "m1" }]),
      openai: { ...lab([{ id: "x" }]), name: "OpenAI" },
      anthropic: { baseUrl: "https://proxy.example/v1", api: "anthropic-messages", models: [] },
    });
    served = [];
    await service().syncEndpoints();
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(["https://lab.example/v1/models"]);
    expect((await listed()).lab?.models).toEqual([{ id: "m1" }]);
  });

  it("does not load Pi's runtime when models.json has no custom endpoint", async () => {
    await writeModels({ anthropic: { baseUrl: "https://proxy.example/v1" } });
    const builtinProviderIds = vi.fn(async () => new Set<string>());
    await service({ builtinProviderIds }).syncEndpoints();
    expect(builtinProviderIds).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

async function mkdirp(root: string): Promise<void> {
  await mkdir(join(root, "agent"), { recursive: true });
}
