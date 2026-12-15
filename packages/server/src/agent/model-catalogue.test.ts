import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { HandlerRegistry, type RpcHandlerContext } from "../ws/router.js";
import type { AgentManager } from "./agent-manager.js";
import {
  CATALOGUE_RETRY_MAX_MS,
  CATALOGUE_RETRY_MIN_MS,
  type DefaultModel,
  type ListProviderModelsResult,
  ModelCatalogue,
  registerModelHandlers,
} from "./model-catalogue.js";
import type { AgentClient, AgentModelDefinition, AgentSession } from "./provider-contract.js";

/** A client whose sessionless lookups are counted and settled by the test, in arrival order. */
function scriptedClient() {
  const pending: PromiseWithResolvers<AgentModelDefinition[]>[] = [];
  let arrived = Promise.withResolvers<void>();
  const counts = { models: 0, defaults: 0 };
  const client = {
    listModels: (opts?: { session?: AgentSession }) => {
      if (opts?.session) return Promise.resolve([{ id: `live:${opts.session.id}` }]);
      counts.models += 1;
      const lookup = Promise.withResolvers<AgentModelDefinition[]>();
      pending.push(lookup);
      arrived.resolve();
      return lookup.promise;
    },
    resolveDefaultModel: () => {
      counts.defaults += 1;
      return Promise.resolve<DefaultModel>({ provider: "anthropic", model: `m${counts.defaults}` });
    },
  } as unknown as AgentClient;
  /** The oldest lookup still running, once one has started. */
  async function nextLookup(): Promise<PromiseWithResolvers<AgentModelDefinition[]>> {
    while (pending.length === 0) {
      arrived = Promise.withResolvers<void>();
      await arrived.promise;
    }
    return pending.shift()!;
  }
  const answer = async (modelIds: string[]) =>
    (await nextLookup()).resolve(modelIds.map((id) => ({ id }) as AgentModelDefinition));
  const fail = async (message: string) => (await nextLookup()).reject(new Error(message));
  return { client, counts, answer, fail };
}

function rig(inputFiles: readonly string[] = []) {
  const scripted = scriptedClient();
  const clock = { now: 1_000_000 };
  const catalogue = new ModelCatalogue({
    resolveClient: () => scripted.client,
    inputFiles: () => inputFiles,
    now: () => clock.now,
  });
  return { ...scripted, catalogue, clock };
}

const ids = (models: AgentModelDefinition[]) => models.map((m) => m.id);

describe("ModelCatalogue", () => {
  it("answers concurrent requests with one lookup", async () => {
    const { catalogue, counts, answer } = rig();
    const requests = Array.from({ length: 9 }, () => catalogue.listModels("pi"));
    await answer(["a", "b"]);
    const results = await Promise.all(requests);
    expect(counts.models).toBe(1);
    for (const models of results) expect(ids(models)).toEqual(["a", "b"]);
  });

  it("keeps an answer while the input files are unchanged and looks again when one changes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "model-catalogue-"));
    const models = join(dir, "models.json");
    writeFileSync(models, "{}");
    const { catalogue, counts, answer } = rig([models, join(dir, "absent.json")]);

    const first = catalogue.listModels("pi");
    await answer(["a"]);
    expect(ids(await first)).toEqual(["a"]);
    expect(ids(await catalogue.listModels("pi"))).toEqual(["a"]);
    expect(counts.models).toBe(1);

    writeFileSync(models, '{"providers":{}}');
    const second = catalogue.listModels("pi");
    await answer(["a", "new"]);
    expect(ids(await second)).toEqual(["a", "new"]);
    expect(counts.models).toBe(2);
  });

  it("after a failure with nothing to serve, refuses at once until the pause ends, then doubles it", async () => {
    const { catalogue, counts, fail, answer, clock } = rig();
    const first = catalogue.listModels("pi");
    await fail("pi request 'get_available_models' timed out");
    await expect(first).rejects.toThrow(/timed out/);

    await expect(catalogue.listModels("pi")).rejects.toThrow(/timed out/);
    expect(counts.models).toBe(1);

    clock.now += CATALOGUE_RETRY_MIN_MS;
    const second = catalogue.listModels("pi");
    await fail("again");
    await expect(second).rejects.toThrow("again");
    expect(counts.models).toBe(2);

    clock.now += CATALOGUE_RETRY_MIN_MS;
    await expect(catalogue.listModels("pi")).rejects.toThrow("again");
    expect(counts.models).toBe(2);

    clock.now += CATALOGUE_RETRY_MIN_MS;
    const third = catalogue.listModels("pi");
    await answer(["back"]);
    expect(ids(await third)).toEqual(["back"]);
    expect(counts.models).toBe(3);
  });

  it("caps the pause at the maximum", async () => {
    const { catalogue, counts, fail, clock } = rig();
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const request = catalogue.listModels("pi");
      await fail("down");
      await expect(request).rejects.toThrow("down");
      clock.now += CATALOGUE_RETRY_MAX_MS;
    }
    expect(counts.models).toBe(6);
  });

  it("serves the last good answer when a later lookup fails", async () => {
    const { catalogue, counts, answer, fail, clock } = rig();
    const first = catalogue.listModels("pi");
    await answer(["good"]);
    await first;

    catalogue.invalidate();
    const second = catalogue.listModels("pi");
    await fail("down");
    expect(ids(await second)).toEqual(["good"]);
    expect(ids(await catalogue.listModels("pi"))).toEqual(["good"]);
    expect(counts.models).toBe(2);

    clock.now += CATALOGUE_RETRY_MIN_MS;
    const third = catalogue.listModels("pi");
    await answer(["fresh"]);
    expect(ids(await third)).toEqual(["fresh"]);
  });

  it("looks again after invalidate(), even during a pause", async () => {
    const { catalogue, counts, fail, answer } = rig();
    const first = catalogue.listModels("pi");
    await fail("down");
    await expect(first).rejects.toThrow("down");

    catalogue.invalidate();
    const second = catalogue.listModels("pi");
    await answer(["after update"]);
    expect(ids(await second)).toEqual(["after update"]);
    expect(counts.models).toBe(2);
  });

  it("keeps one answer per cwd and caches the default model apart from the list", async () => {
    const { catalogue, counts } = rig();
    expect(await catalogue.defaultModel("pi", "/a")).toEqual({
      provider: "anthropic",
      model: "m1",
    });
    expect(await catalogue.defaultModel("pi", "/a")).toEqual({
      provider: "anthropic",
      model: "m1",
    });
    expect(await catalogue.defaultModel("pi", "/b")).toEqual({
      provider: "anthropic",
      model: "m2",
    });
    expect(counts).toEqual({ models: 0, defaults: 2 });
  });

  it("answers from a live session without caching or a sessionless lookup", async () => {
    const { catalogue, counts } = rig();
    const session = { id: "s1" } as AgentSession;
    expect(ids(await catalogue.listModels("pi", { session }))).toEqual(["live:s1"]);
    expect(counts.models).toBe(0);
  });
});

/** Runs every queued microtask (the catalogue's steps when no file is read). */
function flushMicrotasks(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setImmediate(resolve);
  return promise;
}

describe("ModelCatalogue live-session reload", () => {
  /** `withFiles: false`: no input file, so nothing waits on I/O. */
  function liveRig(withFiles = true) {
    const dir = mkdtempSync(join(tmpdir(), "model-catalogue-live-"));
    const models = join(dir, "models.json");
    writeFileSync(models, "{}");
    const seen: Array<string | undefined> = [];
    const catalogue = new ModelCatalogue({
      resolveClient: () => scriptedClient().client,
      inputFiles: (_provider, cwd) => {
        seen.push(cwd);
        return withFiles ? [models] : [];
      },
    });
    let reloads = 0;
    let gate: PromiseWithResolvers<void> | undefined;
    let failNext = false;
    const session = {
      id: "s1",
      reloadModels: async () => {
        reloads += 1;
        await gate?.promise;
        if (failNext) {
          failNext = false;
          throw new Error("process gone");
        }
        return true;
      },
    } as unknown as AgentSession;
    return {
      catalogue,
      session,
      models,
      seen,
      reloads: () => reloads,
      hold: () => (gate = Promise.withResolvers<void>()),
      failNext: () => (failNext = true),
    };
  }

  it("reloads a session once when first asked and again only after its files change", async () => {
    const { catalogue, session, models, reloads, seen } = liveRig();
    expect(ids(await catalogue.listModels("pi", { cwd: "/w", session }))).toEqual(["live:s1"]);
    expect(reloads()).toBe(1);
    expect(seen).toEqual(["/w"]);

    await catalogue.listModels("pi", { cwd: "/w", session });
    expect(reloads()).toBe(1);

    writeFileSync(models, '{"providers":{}}');
    await catalogue.listModels("pi", { cwd: "/w", session });
    expect(reloads()).toBe(2);
  });

  it("answers concurrent requests after one reload", async () => {
    const { catalogue, session, reloads, hold } = liveRig(false);
    const gate = hold();
    const requests = [1, 2, 3].map(() => catalogue.listModels("pi", { session }));
    // Every request reaches the running reload before it is let go.
    await flushMicrotasks();
    gate.resolve();
    for (const models of await Promise.all(requests)) expect(ids(models)).toEqual(["live:s1"]);
    expect(reloads()).toBe(1);
  });

  it("still answers when a reload fails, and does not retry it until the files change", async () => {
    const { catalogue, session, models, reloads, failNext } = liveRig();
    failNext();
    expect(ids(await catalogue.listModels("pi", { session }))).toEqual(["live:s1"]);
    await catalogue.listModels("pi", { session });
    expect(reloads()).toBe(1);

    writeFileSync(models, '{"providers":{"x":{}}}');
    await catalogue.listModels("pi", { session });
    expect(reloads()).toBe(2);
  });
});

describe("list_provider_models / resolve_default_model handlers", () => {
  function handlers() {
    const scripted = scriptedClient();
    const order: string[] = [];
    const session = {
      id: "s1",
      provider: "mock",
      reloadModels: async () => {
        order.push("reload");
        return true;
      },
    } as unknown as AgentSession;
    const manager = {
      get: (id: string) => (id === "a1" ? { session, record: { cwd: "/agent-cwd" } } : undefined),
    } as unknown as Pick<AgentManager, "get">;
    const registry = new HandlerRegistry();
    const inputCwds: Array<string | undefined> = [];
    registerModelHandlers(registry, {
      manager,
      catalogue: new ModelCatalogue({
        resolveClient: () => scripted.client,
        inputFiles: (_provider, cwd) => {
          inputCwds.push(cwd);
          return [];
        },
      }),
      syncEndpoints: async (provider) => {
        order.push(`sync:${provider}`);
      },
    });
    const call = (type: string, message: Record<string, unknown>) =>
      registry.get(type)!({ message, requestId: "r1" } as unknown as RpcHandlerContext);
    return { ...scripted, call, order, inputCwds };
  }

  it("syncs endpoints before listing only when asked to refresh, and reloads with the agent's cwd", async () => {
    const { call, order, inputCwds } = handlers();
    await call("list_provider_models", { provider: "mock", agentId: "a1" });
    expect(order).toEqual(["reload"]);
    expect(inputCwds).toEqual(["/agent-cwd"]);

    await call("list_provider_models", { provider: "mock", agentId: "a1", refresh: true });
    expect(order).toEqual(["reload", "sync:mock"]);
  });

  it("lists from the agent's live process when it belongs to the requested provider", async () => {
    const { call } = handlers();
    const result = (await call("list_provider_models", {
      provider: "mock",
      agentId: "a1",
    })) as ListProviderModelsResult;
    expect(result).toMatchObject({
      type: "list_provider_models_response",
      requestId: "r1",
      provider: "mock",
    });
    expect(ids(result.models)).toEqual(["live:s1"]);
  });

  it("uses the catalogue for no agent, an unknown one, or another provider's session", async () => {
    const { call, counts, answer } = handlers();
    const requests = [
      call("list_provider_models", { provider: "mock" }),
      call("list_provider_models", { provider: "mock", agentId: "nope" }),
      call("list_provider_models", { provider: "pi", agentId: "a1" }),
    ];
    await answer(["fresh"]);
    await answer(["fresh"]);
    const results = (await Promise.all(requests)) as ListProviderModelsResult[];
    for (const result of results) expect(ids(result.models)).toEqual(["fresh"]);
    // `mock` and `pi` are two catalogue entries; the two `mock` requests shared one lookup.
    expect(counts.models).toBe(2);
  });

  it("answers resolve_default_model from the catalogue", async () => {
    const { call } = handlers();
    expect(await call("resolve_default_model", { provider: "pi", cwd: "/w" })).toEqual({
      type: "resolve_default_model_response",
      requestId: "r1",
      provider: "pi",
      model: "m1",
      modelProvider: "anthropic",
      thinkingLevel: undefined,
    });
  });
});
