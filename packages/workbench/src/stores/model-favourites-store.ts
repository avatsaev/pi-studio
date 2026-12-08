/**
 * Starred models, per device: an ordered list of `{ provider, modelId }` kept in the host's
 * storage. The model menu, Settings → Models and the Alt+] / Alt+[ shortcut share the pure helpers
 * below. A model's identity includes its provider, so one id under two providers is two entries.
 */

import type { ComboboxOption } from "@av-pi-studio/ui-library";
import { create } from "zustand";
import { getHost, onHostInstalled } from "../host/install.js";

export const MODEL_FAVOURITES_STORAGE_KEY = "pi-studio-model-favourites";

export interface FavouriteModel {
  /** The provider, as `setModel` takes it (the model row's `group`). */
  provider: string;
  modelId: string;
}

/** The identity string of a model: `provider/modelId`. */
export function favouriteKey(model: FavouriteModel): string {
  return `${model.provider}/${model.modelId}`;
}

function isFavourite(value: unknown): value is FavouriteModel {
  if (typeof value !== "object" || value === null) return false;
  const { provider, modelId } = value as Record<string, unknown>;
  return typeof provider === "string" && typeof modelId === "string";
}

let warned = false;

/** The stored list; a missing value is empty, an unreadable or wrong-shaped one is empty and logged once. */
export function parseFavourites(raw: string | null): FavouriteModel[] {
  if (raw === null) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (typeof data === "object" && data !== null && "version" in data && "favourites" in data) {
      const { version, favourites } = data;
      if (version === 1 && Array.isArray(favourites) && favourites.every(isFavourite)) {
        const seen = new Set<string>();
        const list: FavouriteModel[] = [];
        for (const f of favourites) {
          const key = favouriteKey(f);
          if (seen.has(key)) continue;
          seen.add(key);
          list.push({ provider: f.provider, modelId: f.modelId });
        }
        return list;
      }
    }
  } catch {
    // falls through to the shared warning
  }
  if (!warned) {
    warned = true;
    console.warn(`[model-favourites] ignoring unreadable "${MODEL_FAVOURITES_STORAGE_KEY}"`);
  }
  return [];
}

/** Appends `model` when absent, removes it when present. */
export function toggleFavourite(
  list: readonly FavouriteModel[],
  model: FavouriteModel,
): FavouriteModel[] {
  const key = favouriteKey(model);
  if (list.some((f) => favouriteKey(f) === key)) return list.filter((f) => favouriteKey(f) !== key);
  return [...list, { provider: model.provider, modelId: model.modelId }];
}

/** Moves the entry at `from` to index `to`; out-of-range indices return the list unchanged. */
export function moveFavourite(
  list: readonly FavouriteModel[],
  from: number,
  to: number,
): FavouriteModel[] {
  const inRange = (i: number) => Number.isInteger(i) && i >= 0 && i < list.length;
  if (!inRange(from) || !inRange(to) || from === to) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item!);
  return next;
}

/**
 * Splits menu options into the favourites, in stored order, and the rest, in their given order.
 * An option's provider is its `group`; a favourite with no matching option is skipped.
 */
export function orderMenuOptions(
  options: readonly ComboboxOption<string>[],
  favourites: readonly FavouriteModel[],
): { favourites: ComboboxOption<string>[]; rest: ComboboxOption<string>[] } {
  const byKey = new Map<string, ComboboxOption<string>>();
  for (const o of options) {
    const key = favouriteKey({ provider: o.group ?? "", modelId: o.value });
    if (!byKey.has(key)) byKey.set(key, o);
  }
  const picked = new Set<ComboboxOption<string>>();
  const starred: ComboboxOption<string>[] = [];
  for (const f of favourites) {
    const o = byKey.get(favouriteKey(f));
    if (o && !picked.has(o)) {
      picked.add(o);
      starred.push(o);
    }
  }
  return { favourites: starred, rest: options.filter((o) => !picked.has(o)) };
}

/**
 * The favourite after (`1`) or before (`-1`) `current`, wrapping. `current` not in the list gives
 * the first (next) or last (previous); an empty list gives null.
 */
export function nextFavourite(
  list: readonly FavouriteModel[],
  current: FavouriteModel | null,
  direction: 1 | -1,
): FavouriteModel | null {
  if (list.length === 0) return null;
  const key = current ? favouriteKey(current) : null;
  const index = key === null ? -1 : list.findIndex((f) => favouriteKey(f) === key);
  if (index < 0) return direction > 0 ? list[0]! : list[list.length - 1]!;
  return list[(index + direction + list.length) % list.length]!;
}

/** The favourites the daemon offers now (`catalogue` rows are `{ id, provider }`), in stored order. */
export function availableFavourites(
  list: readonly FavouriteModel[],
  catalogue: readonly { id: string; provider: string }[],
): FavouriteModel[] {
  const offered = new Set(
    catalogue.map((m) => favouriteKey({ provider: m.provider, modelId: m.id })),
  );
  return list.filter((f) => offered.has(favouriteKey(f)));
}

interface ModelFavouritesState {
  favourites: FavouriteModel[];
  toggle(model: FavouriteModel): void;
  move(from: number, to: number): void;
  remove(model: FavouriteModel): void;
}

function persist(favourites: FavouriteModel[]): void {
  getHost().storage.set(MODEL_FAVOURITES_STORAGE_KEY, JSON.stringify({ version: 1, favourites }));
}

export const useModelFavouritesStore = create<ModelFavouritesState>()((set, get) => {
  const commit = (favourites: FavouriteModel[]) => {
    set({ favourites });
    persist(favourites);
  };
  return {
    favourites: parseFavourites(getHost().storage.get(MODEL_FAVOURITES_STORAGE_KEY)),
    toggle: (model) => commit(toggleFavourite(get().favourites, model)),
    move(from, to) {
      const next = moveFavourite(get().favourites, from, to);
      if (next.some((f, i) => f !== get().favourites[i])) commit(next);
    },
    remove(model) {
      const key = favouriteKey(model);
      const { favourites } = get();
      if (favourites.some((f) => favouriteKey(f) === key)) {
        commit(favourites.filter((f) => favouriteKey(f) !== key));
      }
    },
  };
});

// The list was read at module load, from the fallback host; re-read it from the installed host.
onHostInstalled((host) => {
  useModelFavouritesStore.setState({
    favourites: parseFavourites(host.storage.get(MODEL_FAVOURITES_STORAGE_KEY)),
  });
});
