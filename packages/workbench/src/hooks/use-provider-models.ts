/**
 * `use-provider-models` — TanStack Query wrapper over `list_provider_models`
 * (`client.providers.listModels`, sprint-043). Read-through cached by `[provider, agentId]`: a
 * subsequent open of the model picker shows the cached list immediately (`isLoading: false`)
 * while a background refetch keeps it current, instead of re-showing a loading spinner every
 * time — mirrors `use-file-diff.ts`/`use-explorer.ts`'s existing RPC-query convention.
 *
 * `agentId` scopes the list to that agent: when it has a live process the daemon answers from it,
 * since Pi reads `models.json` once per process and a fresh discovery can offer a model that
 * agent's `set_model` rejects ("Model not found") after the file was edited.
 *
 * Every chat mounts this query, so it asks again only when its answer is older than
 * `PROVIDER_MODELS_STALE_MS`: focus does not refetch, and a failure is not retried (the
 * daemon pauses after a failed lookup anyway). Opening the model menu fetches with `refresh`
 * ({@link refreshProviderModels}), and a login, logout or custom-provider change invalidates
 * `rpcKeys.providerModelsAll()`.
 */

import { useQuery, type QueryClient } from "@tanstack/react-query";
import type { PiStudioClient, ProviderModel } from "@av-pi-studio/client";
import { useConnectionStore } from "../lib/connection/connection-store.js";
import { rpcKeys } from "../lib/connection/rpc-keys.js";

/** How long a model list counts as current without asking the daemon again. */
const PROVIDER_MODELS_STALE_MS = 5 * 60_000;

/** The query function, shared with callers that read the same cache outside React. */
export async function fetchProviderModels(
  client: PiStudioClient,
  provider: string,
  agentId: string | null | undefined,
  refresh = false,
): Promise<ProviderModel[]> {
  const res = await client.providers.listModels(provider, {
    ...(agentId ? { agentId } : {}),
    ...(refresh ? { refresh } : {}),
  });
  return res.models;
}

/**
 * The model menu's open: fetch into the same cache with `refresh`, so the daemon first asks custom
 * providers' endpoints for new models (throttled daemon-side, swe/features/model-list-refresh.md). The
 * cached rows stay on screen meanwhile. A fetch already running (the one opening the menu enabled) is
 * joined instead, without `refresh`. A failure lands in the query's error state.
 */
export function refreshProviderModels(
  queryClient: QueryClient,
  client: PiStudioClient,
  provider: string,
  agentId: string | null | undefined,
): void {
  queryClient
    .fetchQuery({
      queryKey: rpcKeys.providerModels(provider, agentId),
      queryFn: () => fetchProviderModels(client, provider, agentId, true),
      staleTime: 0,
    })
    .catch(() => {});
}

export function useProviderModels(
  provider: string,
  agentId: string | null | undefined,
  enabled = true,
) {
  const client = useConnectionStore((s) => s.client);

  return useQuery({
    queryKey: rpcKeys.providerModels(provider, agentId),
    queryFn: (): Promise<ProviderModel[]> => {
      if (!client) throw new Error("not connected");
      return fetchProviderModels(client, provider, agentId);
    },
    enabled: Boolean(client) && Boolean(provider) && enabled,
    staleTime: PROVIDER_MODELS_STALE_MS,
    refetchOnWindowFocus: false,
    retry: false,
  });
}
