/**
 * The persona's pack request, held outside the onboarding (`swe/features/desktop-onboarding.md` O12,
 * § Behavior apply): "Scientist" adds `science` to the daemon's selection with `setExtensionPacks`
 * (the SDK waits up to 15 minutes for the answer), which outlives the onboarding, so the summary and the
 * toast read the same request. A module-level store, reset at the start of each run
 * (`persona-apply.ts#resetPersonaRun`); it imports nothing of the onboarding's own store.
 *
 * `markEnded` is called when the onboarding ends: a request that settles after that gives a toast with
 * "Open Settings" (the Extensions category); one that settles before is only what the summary shows.
 */

import { type PiStudioClient } from "@av-pi-studio/client";
import { useToastStore } from "@av-pi-studio/ui-library";
import { create } from "zustand";
import { queryClient } from "../../lib/connection/query-client.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import { useUiStore } from "../../stores/ui-store.js";
import { type PackResponse, packState } from "../extensions/extensions-presentation.js";
import { packSelectionWith } from "./onboarding-flow.js";
import { packToast } from "./pack-install.js";

/** The three calls the store makes. */
export type PackClient = Pick<
  PiStudioClient,
  "listExtensionPacks" | "setExtensionPacks" | "syncExtensionPacks"
>;

/** Long enough to read and act on; still dismisses itself. */
const TOAST_DURATION_MS = 12_000;

export interface PackInstallState {
  /** The pack this run asked for; `null` until a request starts. */
  pack: string | null;
  inFlight: boolean;
  /** How the last request ended: the daemon's answer, or the error (timeout, dropped link). */
  response: PackResponse | undefined;
  /** The onboarding ended: a request settling now gives a toast. */
  ended: boolean;
  /**
   * Adds `added` to the daemon's current selection (read first, so nothing is deselected: D11) and
   * waits for the answer. Nothing is sent when the selection already holds them: the list answer is the
   * state. Ignored while a request is in flight.
   */
  start(client: PackClient, added: readonly string[]): Promise<void>;
  /** The summary's Retry: `syncExtensionPacks`, which installs what is pending or failed. */
  retry(client: PackClient): Promise<void>;
  markEnded(): void;
  reset(): void;
}

/** How often a sync that was already running when the pack was found selected is asked about. */
export const SYNC_POLL_MS = 2_000;

/**
 * The list answer once no sync is running: the pack was already selected, and a sync (the daemon's
 * start-up one, another client's) may still be installing it. The answer the store keeps is final.
 */
async function settled(client: PackClient, list: PackResponse): Promise<PackResponse> {
  let current = list;
  while (!(current instanceof Error) && current.syncInProgress === true) {
    await new Promise((resolve) => setTimeout(resolve, SYNC_POLL_MS));
    current = await client.listExtensionPacks();
  }
  return current;
}

const INITIAL = { pack: null, inFlight: false, response: undefined, ended: false };

/** Bumped by `reset`: an answer that arrives for an earlier run is dropped. */
let generation = 0;

export const usePackInstallStore = create<PackInstallState>()((set, get) => {
  async function run(request: () => Promise<PackResponse>): Promise<void> {
    const mine = generation;
    set({ inFlight: true, response: undefined });
    let response: PackResponse;
    try {
      response = await request();
    } catch (error) {
      response = error instanceof Error ? error : new Error(String(error));
    }
    if (mine !== generation) return;
    set({ inFlight: false, response });
    // Settings → Extensions, mounted later or already, reads the daemon's state again.
    void queryClient.invalidateQueries({ queryKey: rpcKeys.extensionPacks() });
    const { pack, ended } = get();
    if (ended && pack !== null) announce(pack, response);
  }

  return {
    ...INITIAL,

    start(client, added) {
      const pack = added[0];
      if (get().inFlight || pack === undefined) return Promise.resolve();
      set({ pack });
      return run(async () => {
        const list = await client.listExtensionPacks();
        const selection = packSelectionWith(list.selected, added);
        return selection === null ? settled(client, list) : client.setExtensionPacks(selection);
      });
    },

    retry(client) {
      if (get().inFlight || get().pack === null) return Promise.resolve();
      return run(() => client.syncExtensionPacks());
    },

    markEnded() {
      set({ ended: true });
    },

    reset() {
      generation += 1;
      set({ ...INITIAL });
    },
  };
});

function announce(pack: string, response: PackResponse): void {
  const toast = packToast(packState(pack, response, false));
  if (toast === null) return;
  useToastStore.getState().show(toast.text, {
    variant: toast.variant,
    durationMs: TOAST_DURATION_MS,
    action: {
      label: "Open Settings",
      onSelect: () => useUiStore.getState().openSettingsAt("extensions"),
    },
  });
}
