/**
 * Switching a session's model — the one path the model menu and the Alt+] / Alt+[ shortcut share
 * (swe/features/model-favourites.md).
 *
 * `modelProvider` is the model's OWN underlying LLM provider (e.g. `"anthropic"`) — REQUIRED by
 * `client.agent(id).setModel(provider, modelId)`'s `provider` argument. Never hardcode the
 * pi-studio provider id ("pi") there; Pi has no model registered under a provider literally named
 * "pi" (sprint-043's "Model not found: pi/<modelId>" bug).
 */

import type { PiStudioClient, ProviderModel } from "@av-pi-studio/client";
import type { QueryClient } from "@tanstack/react-query";
import { fetchProviderModels } from "../../hooks/use-provider-models.js";
import { isSessionCompacting } from "../../hooks/use-is-compacting.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { ensureMaterialized } from "../../stores/materialize.js";
import {
  availableFavourites,
  favouriteKey,
  nextFavourite,
  useModelFavouritesStore,
  type FavouriteModel,
} from "../../stores/model-favourites-store.js";
import { useModelSwitchNoticeStore } from "../../stores/model-switch-notice-store.js";
import { useSessionStore } from "../../stores/session-store.js";

/** The provider whose catalogue the model menu (and so the shortcut) switches within. */
const MODEL_PROVIDER = "pi";

/**
 * Optimistically shows the pick, then applies it. Single path whether or not the session is
 * already materialized: `ensureMaterialized` is a no-op once bound (the common case now that
 * `tab-store.ts` `openNewChat` materializes eagerly) and otherwise awaits whatever in-flight
 * materialize is already running — the optimistic `setModel` just before it already updated the
 * entry that materialize reads `config.model`/`config.modelProvider` from, so there is no
 * dropped-pick race even when this fires while the eager materialize is still in flight.
 *
 * Resolves `null` when applied (or when there is nothing to apply it to: no connection, or a pick
 * carrying no provider), otherwise the reason to show. A rejected pick is undone — unless
 * something newer (another pick, an `agent_update`) already replaced it — so the picker never
 * claims a model the agent isn't on.
 */
export async function switchModel(
  client: PiStudioClient | null,
  sessionId: string,
  modelId: string,
  modelProvider?: string,
): Promise<string | null> {
  const store = useSessionStore.getState();
  const before = store.sessions[sessionId];
  const previous = { model: before?.model, provider: before?.modelProvider };
  store.setModel(sessionId, modelId, modelProvider);
  if (!client || !modelProvider) return null;
  try {
    const agentId = await ensureMaterialized(client, sessionId);
    await client.agent(agentId).setModel(modelProvider, modelId);
    return null;
  } catch (rejection: unknown) {
    const { sessions, setModel } = useSessionStore.getState();
    const current = sessions[sessionId];
    if (current?.model === modelId && current.modelProvider === modelProvider) {
      setModel(sessionId, previous.model, previous.provider);
    }
    const message = rejection instanceof Error ? rejection.message : String(rejection);
    return `Couldn't switch model: ${message}`;
  }
}

export interface CycleTarget extends FavouriteModel {
  /** What the note calls the model: its display name, else its id. */
  label: string;
}

/**
 * The favourite an Alt+] (`1`) / Alt+[ (`-1`) press switches to: the next one the daemon offers,
 * wrapping; `null` when there is none, or it is the model already in use. A session whose
 * provider is unknown (a stream update that carried none) is matched by model id in the
 * catalogue.
 */
export function cycleTarget(
  favourites: readonly FavouriteModel[],
  catalogue: readonly ProviderModel[],
  current: { model?: string; modelProvider?: string },
  direction: 1 | -1,
): CycleTarget | null {
  const offered = catalogue.filter(
    (m): m is ProviderModel & { provider: string } => m.provider !== undefined,
  );
  const available = availableFavourites(favourites, offered);
  const provider = current.modelProvider ?? offered.find((m) => m.id === current.model)?.provider;
  const here: FavouriteModel | null =
    current.model !== undefined && provider !== undefined
      ? { provider, modelId: current.model }
      : null;
  const target = nextFavourite(available, here, direction);
  if (target === null || (here !== null && favouriteKey(target) === favouriteKey(here))) {
    return null;
  }
  const row = offered.find(
    (m) => favouriteKey({ provider: m.provider, modelId: m.id }) === favouriteKey(target),
  );
  return { ...target, label: row?.label ?? target.modelId };
}

/**
 * Alt+] / Alt+[ on a chat: switch to the next/previous favourite, like picking it in the model
 * menu. Does nothing while the session compacts, with no usable favourite, or when the catalogue
 * cannot be had; the composer shows `Model: <label>` (or the refusal) through the notice store.
 */
export async function cycleFavouriteModel(
  queryClient: QueryClient,
  client: PiStudioClient | null,
  sessionId: string,
  direction: 1 | -1,
): Promise<void> {
  const session = useSessionStore.getState().sessions[sessionId];
  if (!client || !session || isSessionCompacting(sessionId)) return;
  if (useModelFavouritesStore.getState().favourites.length === 0) return;
  let catalogue: ProviderModel[];
  try {
    // The cache the model menu and the composer keep warm under the same key.
    catalogue = await queryClient.ensureQueryData({
      queryKey: rpcKeys.providerModels(MODEL_PROVIDER, session.agentId),
      queryFn: () => fetchProviderModels(client, MODEL_PROVIDER, session.agentId),
    });
  } catch {
    return;
  }
  // The await may have let the session start compacting or change its model.
  const latest = useSessionStore.getState().sessions[sessionId];
  if (!latest || isSessionCompacting(sessionId)) return;
  const { favourites } = useModelFavouritesStore.getState();
  const target = cycleTarget(favourites, catalogue, latest, direction);
  if (target === null) return;
  const error = await switchModel(client, sessionId, target.modelId, target.provider);
  useModelSwitchNoticeStore
    .getState()
    .show(
      sessionId,
      error === null
        ? { kind: "note", text: `Model: ${target.label}` }
        : { kind: "error", text: error },
    );
}
