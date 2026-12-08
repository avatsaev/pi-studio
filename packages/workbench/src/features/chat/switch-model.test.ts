import { beforeEach, describe, expect, it } from "vitest";
import type { PiStudioClient, ProviderModel } from "@av-pi-studio/client";
import { useSessionStore, type SessionEntry } from "../../stores/session-store.js";
import { EMPTY_WINDOW } from "../../timeline/window.js";
import { cycleTarget, switchModel } from "./switch-model.js";

const catalogue: ProviderModel[] = [
  { id: "sonnet", label: "Claude Sonnet", provider: "anthropic" },
  { id: "opus", provider: "anthropic" },
  { id: "gpt", label: "GPT", provider: "openai" },
  { id: "sonnet", label: "Sonnet via OpenRouter", provider: "openrouter" },
];
const fav = (provider: string, modelId: string) => ({ provider, modelId });
const favourites = [fav("anthropic", "sonnet"), fav("openai", "gpt"), fav("anthropic", "opus")];

describe("cycleTarget", () => {
  it("goes to the next favourite and wraps, labelled by display name else id", () => {
    const at = (model: string, modelProvider: string, direction: 1 | -1) =>
      cycleTarget(favourites, catalogue, { model, modelProvider }, direction);
    expect(at("sonnet", "anthropic", 1)).toEqual({ ...fav("openai", "gpt"), label: "GPT" });
    expect(at("opus", "anthropic", 1)).toEqual({
      ...fav("anthropic", "sonnet"),
      label: "Claude Sonnet",
    });
    expect(at("sonnet", "anthropic", -1)).toEqual({ ...fav("anthropic", "opus"), label: "opus" });
  });

  it("starts from the first (next) or last (previous) when the current model is not a favourite", () => {
    const current = { model: "sonnet", modelProvider: "openrouter" };
    expect(cycleTarget(favourites, catalogue, current, 1)?.modelId).toBe("sonnet");
    expect(cycleTarget(favourites, catalogue, current, -1)?.modelId).toBe("opus");
  });

  it("skips favourites the daemon does not offer", () => {
    const list = [fav("anthropic", "sonnet"), fav("openai", "gone"), fav("openai", "gpt")];
    expect(
      cycleTarget(list, catalogue, { model: "sonnet", modelProvider: "anthropic" }, 1)?.modelId,
    ).toBe("gpt");
  });

  it("does nothing without an offered favourite, or when the only one is current", () => {
    const current = { model: "sonnet", modelProvider: "anthropic" };
    expect(cycleTarget([], catalogue, current, 1)).toBeNull();
    expect(cycleTarget([fav("openai", "gone")], catalogue, current, 1)).toBeNull();
    expect(cycleTarget([fav("anthropic", "sonnet")], catalogue, current, 1)).toBeNull();
  });

  it("tells one id under two providers apart", () => {
    const list = [fav("anthropic", "sonnet"), fav("openrouter", "sonnet")];
    const current = { model: "sonnet", modelProvider: "openrouter" };
    expect(cycleTarget(list, catalogue, current, 1)?.provider).toBe("anthropic");
  });

  it("finds the provider by model id when the session carries none", () => {
    const current = { model: "gpt" };
    expect(cycleTarget(favourites, catalogue, current, 1)?.modelId).toBe("opus");
  });
});

function entry(overrides: Partial<SessionEntry> = {}): SessionEntry {
  return {
    id: "s1",
    agentId: "a1",
    title: "Chat",
    status: "idle",
    cwd: "/work",
    model: "sonnet",
    modelProvider: "anthropic",
    timeline: EMPTY_WINDOW,
    hasHistory: true,
    ...overrides,
  };
}

function clientSetting(setModel: (provider: string, modelId: string) => Promise<unknown>) {
  return { agent: () => ({ setModel }) } as unknown as PiStudioClient;
}

/** A `setModel` that stays pending until `refuse` is called; `requested` resolves once it is. */
function deferredRefusal() {
  const requested = Promise.withResolvers<void>();
  const outcome = Promise.withResolvers<unknown>();
  return {
    requested: requested.promise,
    refuse: (reason: Error) => outcome.reject(reason),
    setModel: () => {
      requested.resolve();
      return outcome.promise;
    },
  };
}

describe("switchModel", () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: {}, order: [], activeSessionId: null });
    useSessionStore.getState().hydrate(entry());
  });

  it("shows the pick at once and sends it with the model's own provider", async () => {
    const calls: string[][] = [];
    const client = clientSetting((provider, modelId) => {
      calls.push([provider, modelId]);
      return Promise.resolve({});
    });
    const done = switchModel(client, "s1", "gpt", "openai");
    expect(useSessionStore.getState().sessions["s1"]).toMatchObject({
      model: "gpt",
      modelProvider: "openai",
    });
    expect(await done).toBeNull();
    expect(calls).toEqual([["openai", "gpt"]]);
  });

  it("undoes a refused pick and returns the reason", async () => {
    const client = clientSetting(() => Promise.reject(new Error("Model not found")));
    expect(await switchModel(client, "s1", "gpt", "openai")).toBe(
      "Couldn't switch model: Model not found",
    );
    expect(useSessionStore.getState().sessions["s1"]).toMatchObject({
      model: "sonnet",
      modelProvider: "anthropic",
    });
  });

  it("keeps a newer pick when an older one is refused", async () => {
    const pending = deferredRefusal();
    const first = switchModel(clientSetting(pending.setModel), "s1", "gpt", "openai");
    await pending.requested;
    useSessionStore.getState().setModel("s1", "opus", "anthropic");
    pending.refuse(new Error("nope"));
    await first;
    expect(useSessionStore.getState().sessions["s1"]?.model).toBe("opus");
  });
});
