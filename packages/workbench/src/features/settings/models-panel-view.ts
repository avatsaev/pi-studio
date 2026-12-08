/**
 * Pure view logic for Settings → Models: the favourite rows (with their availability against the
 * daemon's current catalogue) and the options of the `+ Add a model` picker. Kept out of the
 * `.tsx` so it is unit-testable.
 */

import type { ComboboxOption } from "@av-pi-studio/ui-library";
import { favouriteKey, type FavouriteModel } from "../../stores/model-favourites-store.js";

/** The slice of a daemon catalogue row these helpers read (`ProviderModel`). */
export interface CatalogueModel {
  id: string;
  label?: string;
  provider?: string;
}

export interface FavouriteRow {
  key: string;
  model: FavouriteModel;
  /** The catalogue's human-readable name when the daemon lists the model, else the bare id. */
  label: string;
  /** `provider/modelId` — the identity the row stands for. */
  detail: string;
  /** False only when a catalogue is known and does not offer the model. With no catalogue the
   *  availability is unknown and the row counts as available. */
  available: boolean;
}

/** The catalogue key of a row: `provider/id`, the provider being empty when the daemon gave none. */
function catalogueKey(m: CatalogueModel): string {
  return favouriteKey({ provider: m.provider ?? "", modelId: m.id });
}

/** One row per stored favourite, in stored order. `catalogue` undefined means no daemon list. */
export function favouriteRows(
  favourites: readonly FavouriteModel[],
  catalogue: readonly CatalogueModel[] | undefined,
): FavouriteRow[] {
  const byKey = new Map<string, CatalogueModel>();
  for (const m of catalogue ?? []) {
    const key = catalogueKey(m);
    if (!byKey.has(key)) byKey.set(key, m);
  }
  return favourites.map((model) => {
    const key = favouriteKey(model);
    const listed = byKey.get(key);
    return {
      key,
      model,
      label: listed?.label ?? model.modelId,
      detail: key,
      available: catalogue === undefined || listed !== undefined,
    };
  });
}

/**
 * The models the Add picker offers: every catalogue model not yet a favourite, in catalogue order
 * and without duplicates. `value` is the model id and `group` its provider — the same shape the
 * composer's model menu builds — and `description` carries `provider/id`, so a search matches
 * the provider too.
 */
export function addOptions(
  catalogue: readonly CatalogueModel[],
  favourites: readonly FavouriteModel[],
): ComboboxOption<string>[] {
  const taken = new Set(favourites.map(favouriteKey));
  const options: ComboboxOption<string>[] = [];
  for (const m of catalogue) {
    const key = catalogueKey(m);
    if (taken.has(key)) continue;
    taken.add(key);
    options.push({ value: m.id, label: m.label ?? m.id, description: key, group: m.provider });
  }
  return options;
}

/** The index `delta` steps from `index`, or null when that falls outside the list. */
export function stepIndex(index: number, delta: -1 | 1, length: number): number | null {
  const to = index + delta;
  return to >= 0 && to < length ? to : null;
}
