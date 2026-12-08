import type { ComboboxOption } from "@av-pi-studio/ui-library";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { installHost, resetHostForTests } from "../host/install.js";
import { createTestHost } from "../test/test-host.js";
import {
  availableFavourites,
  favouriteKey,
  MODEL_FAVOURITES_STORAGE_KEY,
  moveFavourite,
  nextFavourite,
  orderMenuOptions,
  parseFavourites,
  toggleFavourite,
  useModelFavouritesStore,
  type FavouriteModel,
} from "./model-favourites-store.js";

const a: FavouriteModel = { provider: "anthropic", modelId: "sonnet" };
const b: FavouriteModel = { provider: "openai", modelId: "gpt" };
const c: FavouriteModel = { provider: "google", modelId: "gemini" };

beforeEach(() => {
  resetHostForTests();
  useModelFavouritesStore.setState({ favourites: [] });
});

describe("toggleFavourite", () => {
  it("appends when absent and removes when present", () => {
    expect(toggleFavourite([a], b)).toEqual([a, b]);
    expect(toggleFavourite([a, b], a)).toEqual([b]);
  });

  it("treats the same id under two providers as distinct", () => {
    const x = { provider: "p1", modelId: "m" };
    const y = { provider: "p2", modelId: "m" };
    expect(toggleFavourite([x], y)).toEqual([x, y]);
    expect(toggleFavourite([x, y], x)).toEqual([y]);
    expect(favouriteKey(x)).not.toBe(favouriteKey(y));
  });
});

describe("moveFavourite", () => {
  it("moves an entry and leaves the input alone", () => {
    const list = [a, b, c];
    expect(moveFavourite(list, 0, 2)).toEqual([b, c, a]);
    expect(moveFavourite(list, 2, 0)).toEqual([c, a, b]);
    expect(list).toEqual([a, b, c]);
  });

  it("ignores out-of-range or equal indices", () => {
    expect(moveFavourite([a, b], 0, 5)).toEqual([a, b]);
    expect(moveFavourite([a, b], -1, 0)).toEqual([a, b]);
    expect(moveFavourite([a, b], 1, 1)).toEqual([a, b]);
  });
});

const opt = (provider: string, id: string): ComboboxOption<string> => ({
  value: id,
  label: id,
  group: provider,
});
describe("orderMenuOptions", () => {
  it("puts favourites first in stored order and keeps the rest's order", () => {
    const options = [opt("anthropic", "sonnet"), opt("openai", "gpt"), opt("google", "gemini")];
    const out = orderMenuOptions(options, [c, a]);
    expect(out.favourites.map((o) => o.value)).toEqual(["gemini", "sonnet"]);
    expect(out.rest.map((o) => o.value)).toEqual(["gpt"]);
  });

  it("matches by provider as well as id, and skips favourites with no option", () => {
    const options = [opt("p1", "m"), opt("p2", "m")];
    const out = orderMenuOptions(options, [{ provider: "p2", modelId: "m" }, a]);
    expect(out.favourites).toEqual([options[1]]);
    expect(out.rest).toEqual([options[0]]);
  });
});

describe("nextFavourite", () => {
  it("steps forward and backward, wrapping", () => {
    expect(nextFavourite([a, b, c], a, 1)).toEqual(b);
    expect(nextFavourite([a, b, c], c, 1)).toEqual(a);
    expect(nextFavourite([a, b, c], a, -1)).toEqual(c);
    expect(nextFavourite([a, b, c], b, -1)).toEqual(a);
  });

  it("starts from the first (next) or last (previous) when current is not a favourite", () => {
    expect(nextFavourite([a, b], c, 1)).toEqual(a);
    expect(nextFavourite([a, b], c, -1)).toEqual(b);
    expect(nextFavourite([a, b], null, 1)).toEqual(a);
  });

  it("tells providers apart and returns null for an empty list", () => {
    const x = { provider: "p1", modelId: "m" };
    const y = { provider: "p2", modelId: "m" };
    expect(nextFavourite([x, y], x, 1)).toEqual(y);
    expect(nextFavourite([a], a, 1)).toEqual(a);
    expect(nextFavourite([], a, 1)).toBeNull();
  });
});

describe("availableFavourites", () => {
  it("drops models the catalogue does not offer, keeping order", () => {
    const catalogue = [
      { id: "gemini", provider: "google" },
      { id: "sonnet", provider: "anthropic" },
    ];
    expect(availableFavourites([a, b, c], catalogue)).toEqual([a, c]);
  });

  it("requires the provider to match", () => {
    expect(availableFavourites([a], [{ id: "sonnet", provider: "other" }])).toEqual([]);
  });
});

describe("parseFavourites", () => {
  it("reads a stored list and drops duplicates", () => {
    const raw = JSON.stringify({ version: 1, favourites: [a, b, a] });
    expect(parseFavourites(raw)).toEqual([a, b]);
    expect(parseFavourites(null)).toEqual([]);
  });

  it("returns empty and warns once for bad shapes", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseFavourites("not json")).toEqual([]);
    expect(parseFavourites(JSON.stringify({ version: 2, favourites: [] }))).toEqual([]);
    expect(parseFavourites(JSON.stringify({ version: 1, favourites: [{ provider: 1 }] }))).toEqual(
      [],
    );
    expect(warn.mock.calls.length).toBeLessThanOrEqual(1);
    warn.mockRestore();
  });
});

describe("useModelFavouritesStore", () => {
  it("loads from the installed host and persists each change", () => {
    const host = createTestHost({
      storage: { [MODEL_FAVOURITES_STORAGE_KEY]: JSON.stringify({ version: 1, favourites: [a] }) },
    });
    installHost(host);
    expect(useModelFavouritesStore.getState().favourites).toEqual([a]);

    useModelFavouritesStore.getState().toggle(b);
    useModelFavouritesStore.getState().move(0, 1);
    expect(JSON.parse(host.data.get(MODEL_FAVOURITES_STORAGE_KEY)!)).toEqual({
      version: 1,
      favourites: [b, a],
    });

    useModelFavouritesStore.getState().remove(b);
    expect(useModelFavouritesStore.getState().favourites).toEqual([a]);
  });
});
